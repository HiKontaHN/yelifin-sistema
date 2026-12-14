import { monitorRoute } from "@/lib/monitoring";
// app/api/inventory/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuth, createErrorResponse, isAuthSuccess, requireModule, getModulePermissions, nullifyKeysDeep } from "@/lib/auth";
import { getDefaultWarehouseForUser, resolveWarehouseId } from "@/lib/warehouses";
import { queryInventoryList } from "@/lib/inventory-list";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/inventory", handleGET);

async function handleGET(request: NextRequest) {
  const auth = await verifyAuth(request, { allowMobileRead: true });
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const deny = await requireModule(auth.data, 'INVENTORY', 'canView');
  if (deny) return deny;

  try {
    const { orgId, userId } = auth.data;
    const { searchParams } = new URL(request.url);
    const search      = searchParams.get("search")?.trim() || null;
    const stockFilter = searchParams.get("stock") || null;
    const page        = Math.max(1, Number(searchParams.get("page"))  || 1);
    const limit       = Math.min(500, Math.max(1, Number(searchParams.get("limit")) || 25));
    const warehouseParam = searchParams.get("warehouse_id");

    let warehouseId: number | null = null;
    if (warehouseParam === "assigned") {
      warehouseId = await getDefaultWarehouseForUser(sql, orgId, userId);
    } else if (warehouseParam) {
      const warehouse = await resolveWarehouseId(sql, orgId, warehouseParam);
      if (warehouse.warehouseId === null) {
        return createErrorResponse(warehouse.error, 400);
      }
      warehouseId = warehouse.warehouseId;
    }

    const payload = await queryInventoryList(sql.query, {
      orgId, warehouseId, search, stockFilter, page, limit,
    });

    // Costo promedio y valor total (agregado, por producto y por variante)
    // solo viajan si el rol tiene show_costs — el frontend ya oculta estas
    // columnas, esto evita que el dato real viaje igual en la respuesta.
    const perms = await getModulePermissions(auth.data, 'INVENTORY');
    if (!perms.showCosts) {
      nullifyKeysDeep(payload, new Set([
        "avg_unit_cost", "total_value", "base_avg_unit_cost", "base_total_value",
      ]));
    }

    return Response.json(payload);

  } catch (error) {
    console.error("GET /api/inventory:", error);
    return createErrorResponse("Error al obtener inventario", 500);
  }
}
