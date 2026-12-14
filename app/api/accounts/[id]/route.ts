import { monitorRoute } from "@/lib/monitoring";
// app/api/accounts/[id]/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuthAndSubscription, createErrorResponse, isAuthSuccess, requireFeature, requireModule } from "@/lib/auth";

const sql = neon(process.env.DATABASE_URL!);

type Params = { params: Promise<{ id: string }> };

export const PATCH = monitorRoute("PATCH /api/accounts/[id]", handlePATCH);
export const DELETE = monitorRoute("DELETE /api/accounts/[id]", handleDELETE);

async function handlePATCH(request: NextRequest, { params }: Params) {
  const auth = await verifyAuthAndSubscription(request, { mobileWriteMethod: "PATCH" });
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.accounts");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'FINANCES', 'canEdit');
  if (deny) return deny;

  try {
    const { userId, orgId } = auth.data;
    const { id } = await params;
    const accountId = Number(id);

    if (isNaN(accountId)) return createErrorResponse("ID inválido", 400);

    const { name, type, is_active } = await request.json();

    const [updated] = await sql`
      UPDATE accounts SET
        name       = COALESCE(${name ?? null}, name),
        type       = COALESCE(${type ?? null}, type),
        is_active  = COALESCE(${is_active !== undefined ? is_active : null}, is_active),
        updated_by = ${userId}
      WHERE id = ${accountId} AND org_id = ${orgId}
      RETURNING *
    `;

    if (!updated) return createErrorResponse("Cuenta no encontrada", 404);

    return Response.json({ data: updated });

  } catch (error) {
    console.error(" PATCH /api/accounts/[id]:", error);
    return createErrorResponse("Error al actualizar cuenta", 500);
  }
}

async function handleDELETE(request: NextRequest, { params }: Params) {
  const auth = await verifyAuthAndSubscription(request, { mobileWriteMethod: "DELETE" });
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.accounts");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'FINANCES', 'canDelete');
  if (deny) return deny;

  try {
    const { userId, orgId } = auth.data;
    const { id } = await params;
    const accountId = Number(id);

    if (isNaN(accountId)) return createErrorResponse("ID inválido", 400);

    await sql`
      UPDATE accounts SET is_active = FALSE, updated_by = ${userId}
      WHERE id = ${accountId} AND org_id = ${orgId}
    `;

    return Response.json({ message: "Cuenta eliminada correctamente" });

  } catch (error) {
    console.error(" DELETE /api/accounts/[id]:", error);
    return createErrorResponse("Error al eliminar cuenta", 500);
  }
}
