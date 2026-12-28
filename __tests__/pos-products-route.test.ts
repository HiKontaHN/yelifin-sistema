import { NextRequest } from "next/server";
import type { PosProduct } from "@/lib/pos-products";

const mockQuery = jest.fn();
const mockSql = jest.fn();
const mockFeature = jest.fn();
const mockModule = jest.fn();
const mockPermissions = jest.fn();
const mockAssignedWarehouse = jest.fn();
const mockResolveWarehouse = jest.fn();

jest.mock("@neondatabase/serverless", () => ({
  neon: () => Object.assign(mockSql, { query: (...args: unknown[]) => mockQuery(...args) }),
}));
jest.mock("@/lib/auth", () => ({
  verifyAuthAndSubscription: async () => ({ data: { orgId: 7, userId: 9 } }),
  isAuthSuccess: () => true,
  requireFeature: (...args: unknown[]) => mockFeature(...args),
  requireModule: (...args: unknown[]) => mockModule(...args),
  getModulePermissions: (...args: unknown[]) => mockPermissions(...args),
  createErrorResponse: (error: string, status: number) => Response.json({ error }, { status }),
}));
jest.mock("@/lib/warehouses", () => ({
  getDefaultWarehouseForUser: (...args: unknown[]) => mockAssignedWarehouse(...args),
  resolveWarehouseId: (...args: unknown[]) => mockResolveWarehouse(...args),
}));

import { GET } from "@/app/api/inventory/pos/route";
import { POS_PRODUCTS_PAGE_SIZE, posVariantStock } from "@/lib/pos-products";

const product: PosProduct = {
  id: 42,
  name: "Café",
  sku: "CAF",
  price: 120,
  image_url: null,
  is_service: false,
  service_cost: null,
  stock: 6,
  base_stock: 2,
  base_avg_unit_cost: 30,
  variants: [{
    id: 81, variant_name: "Molido", sku: "CAF-M", attributes: { molienda: "fina" },
    price_override: 135, image_url: "/molido.png", stock: 4, avg_unit_cost: 36,
  }],
};

function request(query = "") {
  return GET(new NextRequest(`http://localhost/api/inventory/pos${query}`));
}

beforeEach(() => {
  jest.resetAllMocks();
  mockFeature.mockResolvedValue(null);
  mockModule.mockResolvedValue(null);
  mockPermissions.mockResolvedValue({ canView: true, showCosts: true });
  mockAssignedWarehouse.mockResolvedValue(11);
  mockResolveWarehouse.mockResolvedValue({ warehouseId: 12, error: null });
});

it("carga la página de la bodega asignada con stock base y variantes en una consulta", async () => {
  mockQuery.mockResolvedValue([{ ...product, id: "42", in_page: true, in_sale: false }]);

  const response = await request();

  expect(response.status).toBe(200);
  expect(mockFeature).toHaveBeenCalledWith(7, "inventory.view");
  expect(mockModule).toHaveBeenCalledWith(expect.objectContaining({ orgId: 7 }), "PRODUCTS", "canView");
  expect(mockAssignedWarehouse).toHaveBeenCalledWith(expect.anything(), 7, 9);
  expect(mockQuery).toHaveBeenCalledTimes(1);
  const [sql, parameters] = mockQuery.mock.calls[0];
  expect(parameters).toEqual([7, 11, null, POS_PRODUCTS_PAGE_SIZE + 1, 0, null, true]);
  expect(sql).toContain("b.org_id = $1 AND b.warehouse_id = $2");
  expect(sql).toContain("b.variant_id = v.id");
  expect(sql).toContain("b.variant_id IS NULL");
  await expect(response.json()).resolves.toEqual({ data: [product], saleProducts: [], hasMore: false });
  expect(posVariantStock(product, null)).toBe(2);
  expect(posVariantStock(product, 81)).toBe(4);
  expect(posVariantStock(product, 999)).toBe(0);
});

it("pagina y busca en la bodega de la venta sin perder sus artículos fuera de la página", async () => {
  const rows = Array.from({ length: POS_PRODUCTS_PAGE_SIZE + 1 }, (_, index) => ({
    ...product, id: index + 100, in_page: true, in_sale: false,
  }));
  mockQuery.mockResolvedValue([...rows, { ...product, in_page: false, in_sale: true }]);
  mockSql.mockResolvedValue([{ warehouse_id: "12", warehouse_active: true }]);

  const response = await request("?warehouse_id=99&search=caf%25&page=2&sale_id=44");
  const body = await response.json();

  expect(response.status).toBe(200);
  expect(mockModule).toHaveBeenCalledWith(expect.anything(), "SALES", "canView");
  expect(mockResolveWarehouse).not.toHaveBeenCalled();
  expect(mockSql).toHaveBeenCalledWith(expect.anything(), 44, 7);
  expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("si.org_id = $1 AND si.sale_id = $6"), [
    7, 12, "caf%", POS_PRODUCTS_PAGE_SIZE + 1, POS_PRODUCTS_PAGE_SIZE, 44, true,
  ]);
  expect(body.data).toHaveLength(POS_PRODUCTS_PAGE_SIZE);
  expect(body.saleProducts).toEqual([product]);
  expect(body.hasMore).toBe(true);
});

it("usa la bodega elegida en una venta nueva y omite costos de inventario si el rol no los ve", async () => {
  mockPermissions.mockResolvedValue({ canView: true, showCosts: false });
  mockQuery.mockResolvedValue([]);

  expect((await request("?warehouse_id=12")).status).toBe(200);
  expect(mockResolveWarehouse).toHaveBeenCalledWith(expect.anything(), 7, 12);
  expect(mockQuery).toHaveBeenCalledWith(expect.anything(), [7, 12, null, POS_PRODUCTS_PAGE_SIZE + 1, 0, null, false]);
});

it("conserva los servicios sin dar acceso al stock a un rol que no ve inventario", async () => {
  mockPermissions.mockResolvedValue({ canView: false, showCosts: true });
  mockQuery.mockResolvedValue([]);

  expect((await request()).status).toBe(200);
  expect(mockAssignedWarehouse).not.toHaveBeenCalled();
  expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("p.is_service OR"), [
    7, null, null, POS_PRODUCTS_PAGE_SIZE + 1, 0, null, false,
  ]);
});

it("rechaza bodegas ajenas o inactivas antes de consultar existencias", async () => {
  mockResolveWarehouse.mockResolvedValue({ warehouseId: null, error: "Bodega no encontrada o inactiva" });

  expect((await request("?warehouse_id=12")).status).toBe(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

it("rechaza el catálogo de un rol sin acceso a Productos", async () => {
  mockModule.mockResolvedValueOnce(new Response(null, { status: 403 }));

  expect((await request()).status).toBe(403);
  expect(mockQuery).not.toHaveBeenCalled();
});
