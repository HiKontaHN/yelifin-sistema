import { monitorRoute } from "@/lib/monitoring";
// app/api/organization/warehouses/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuthAndSubscription, createErrorResponse, isAuthSuccess, verifyResourceLimit, requireFeature, requireModule } from "@/lib/auth";
import { withTransaction } from "@/lib/db-transaction";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/organization/warehouses", handleGET);
export const POST = monitorRoute("POST /api/organization/warehouses", handlePOST);

async function handleGET(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request, { allowMobileRead: true });
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "inventory.view");
  if (feature) return feature;

  try {
    const { orgId } = auth.data;

    const warehouses = await sql`
      SELECT
        w.id,
        w.name,
        w.is_active,
        w.is_default,
        w.created_at,
        COUNT(DISTINCT ib.product_id)::int AS product_count,
        COALESCE(SUM(ib.qty_available), 0)::int AS unit_count
      FROM warehouses w
      LEFT JOIN inventory_batches ib
        ON ib.warehouse_id = w.id
       AND ib.org_id = w.org_id
       AND ib.qty_available > 0
      WHERE w.org_id = ${orgId}
      GROUP BY w.id
      ORDER BY w.is_default DESC, w.name ASC
    `;

    return Response.json({ data: warehouses });
  } catch (error) {
    console.error("GET /api/organization/warehouses:", error);
    return createErrorResponse("Error al obtener bodegas", 500);
  }
}

async function handlePOST(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "inventory.adjust");
  if (feature) return feature;

  const denyWarehouses = await requireModule(auth.data, 'ADMIN', 'canEdit', 'WAREHOUSES');
  if (denyWarehouses) return denyWarehouses;

  const limit = await verifyResourceLimit(auth.data.orgId, "warehouses");
  if (!limit.withinLimit) {
    return createErrorResponse(limit.error ?? "Límite alcanzado", limit.status, "needsUpgrade" in limit ? !!limit.needsUpgrade : false);
  }

  try {
    const { userId, orgId } = auth.data;
    const { name } = await request.json();

    if (!name?.trim()) return createErrorResponse("El nombre de la bodega es requerido", 400);

    const warehouse = await withTransaction(async (tx) => {
      // Serializa las altas de bodegas de una misma organización para que
      // dos solicitudes concurrentes no intenten crear ambas como default.
      await tx`SELECT id FROM organizations WHERE id = ${orgId} FOR UPDATE`;

      const [created] = await tx`
        INSERT INTO warehouses (org_id, name, is_default, created_by, updated_by)
        SELECT
          ${orgId},
          ${name.trim()},
          NOT EXISTS (
            SELECT 1
            FROM warehouses
            WHERE org_id = ${orgId} AND is_default = TRUE
          ),
          ${userId},
          ${userId}
        RETURNING id, name, is_active, is_default, created_at
      `;
      return created;
    });

    return Response.json({ data: warehouse }, { status: 201 });
  } catch (error) {
    console.error("POST /api/organization/warehouses:", error);
    return createErrorResponse("Error al crear bodega", 500);
  }
}
