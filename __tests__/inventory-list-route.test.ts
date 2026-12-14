import { NextRequest } from "next/server";
import { GET } from "@/app/api/inventory/route";

const mockQuery = jest.fn();
const mockPermissions = jest.fn();
const mockMaskCosts = jest.fn();

jest.mock("@neondatabase/serverless", () => ({
  neon: () => ({ query: (...args: unknown[]) => mockQuery(...args) }),
}));
jest.mock("@/lib/auth", () => ({
  verifyAuth: async () => ({ data: { orgId: 7, userId: 9 } }),
  isAuthSuccess: () => true,
  requireModule: async () => null,
  getModulePermissions: (...args: unknown[]) => mockPermissions(...args),
  nullifyKeysDeep: (...args: unknown[]) => mockMaskCosts(...args),
  createErrorResponse: (error: string, status: number) => Response.json({ error }, { status }),
}));
jest.mock("@/lib/warehouses", () => ({
  getDefaultWarehouseForUser: async () => 11,
  resolveWarehouseId: async () => ({ warehouseId: 12 }),
}));

const stats = {
  total_products: 12, total_physical: 11, total_stock: 16,
  total_value: 85.5, low_stock: 2, out_of_stock: 3,
};

beforeEach(() => {
  mockQuery.mockReset();
  mockPermissions.mockReset().mockResolvedValue({ showCosts: true });
  mockMaskCosts.mockClear();
});

it("consulta estadísticas y página juntas con filtros de la organización parametrizados", async () => {
  const row = { product_id: "42", stock: "3", variants_stock: [], total_value: "25.00" };
  mockQuery.mockResolvedValue([{ total: 7, stats, ...row }]);
  const response = await GET(new NextRequest("http://localhost/api/inventory?warehouse_id=assigned&search=Taza&stock=low&page=2&limit=5"));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: [row], total: 7, page: 2, totalPages: 2, limit: 5, stats });
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("WITH active_products"), [7, 11, "%Taza%", "low", 5, 5]);
});

it("conserva el resumen y los permisos de costo cuando la página está vacía", async () => {
  mockQuery.mockResolvedValue([{ total: 7, stats, product_id: null }]);
  mockPermissions.mockResolvedValue({ showCosts: false });
  const response = await GET(new NextRequest("http://localhost/api/inventory?page=3&limit=5"));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: [], total: 7, page: 3, totalPages: 2, limit: 5, stats });
  expect(mockMaskCosts).toHaveBeenCalledWith(
    expect.objectContaining({ data: [], stats }),
    new Set(["avg_unit_cost", "total_value", "base_avg_unit_cost", "base_total_value"]),
  );
});
