import { neon } from "@neondatabase/serverless";
import type { NextRequest } from "next/server";
import { createErrorResponse, getModulePermissions, isAuthSuccess, requireFeature, requireModule, verifyAuthAndSubscription } from "@/lib/auth";
import { monitorRoute } from "@/lib/monitoring";
import { queryPosProducts } from "@/lib/pos-products-query";
import { getDefaultWarehouseForUser, resolveWarehouseId } from "@/lib/warehouses";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/inventory/pos", handleGET);

async function handleGET(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const { orgId, userId } = auth.data;
  const params = request.nextUrl.searchParams;
  const page = Number(params.get("page") ?? 1);
  const saleParam = params.get("sale_id");
  const saleId = saleParam === null ? null : Number(saleParam);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) {
    return createErrorResponse("Página inválida", 400);
  }
  if (saleId !== null && (!Number.isSafeInteger(saleId) || saleId < 1)) {
    return createErrorResponse("Venta inválida", 400);
  }

  try {
    const [feature, productsDenied, inventory, salesDenied] = await Promise.all([
      requireFeature(orgId, "inventory.view"),
      requireModule(auth.data, "PRODUCTS", "canView"),
      getModulePermissions(auth.data, "INVENTORY"),
      saleId === null ? null : requireModule(auth.data, "SALES", "canView"),
    ]);
    const denied = feature ?? productsDenied ?? salesDenied;
    if (denied) return denied;

    let warehouseId: number | null = null;
    // Los roles sin acceso a inventario aún pueden seleccionar servicios.
    if (saleId !== null) {
      const [sale] = await sql`
        SELECT s.warehouse_id, w.is_active AS warehouse_active
        FROM sales s
        LEFT JOIN warehouses w ON w.id = s.warehouse_id AND w.org_id = s.org_id
        WHERE s.id = ${saleId} AND s.org_id = ${orgId}
      `;
      if (!sale) return createErrorResponse("Venta no encontrada", 404);
      if (inventory.canView) {
        if (sale.warehouse_id == null) {
          warehouseId = await getDefaultWarehouseForUser(sql, orgId, userId);
        } else if (!sale.warehouse_active) {
          return createErrorResponse("Bodega no encontrada o inactiva", 400);
        } else {
          warehouseId = Number(sale.warehouse_id);
        }
      }
    } else if (inventory.canView) {
      const requestedWarehouse = params.get("warehouse_id") ?? "assigned";
      if (requestedWarehouse === "assigned") {
        warehouseId = await getDefaultWarehouseForUser(sql, orgId, userId);
      } else {
        const id = Number(requestedWarehouse);
        if (!Number.isSafeInteger(id) || id < 1) return createErrorResponse("Bodega inválida", 400);
        const warehouse = await resolveWarehouseId(sql, orgId, id);
        if (warehouse.warehouseId === null) return createErrorResponse(warehouse.error, 400);
        warehouseId = warehouse.warehouseId;
      }
    }

    return Response.json(await queryPosProducts(sql.query, {
      orgId, warehouseId, search: params.get("search")?.trim() || null,
      page, saleId, showCosts: inventory.canView && inventory.showCosts,
    }));
  } catch (error) {
    console.error("GET /api/inventory/pos:", error);
    return createErrorResponse("Error al cargar los productos de la venta", 500);
  }
}
