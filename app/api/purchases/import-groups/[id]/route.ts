import { monitorRoute } from "@/lib/monitoring";
import { NextRequest } from "next/server";
import {
  createErrorResponse,
  getModulePermissions,
  isAuthSuccess,
  requireFeature,
  requireModule,
  verifyAuthAndSubscription,
} from "@/lib/auth";
import { withTransaction } from "@/lib/db-transaction";
import { CARDS_NOT_IN_PLAN } from "@/lib/plan-messages";
import { applyImportGroupAction, IMPORT_GROUP_UUID, ImportGroupError, parseImportGroupAction } from "@/lib/purchase-import-group";

export const PATCH = monitorRoute("PATCH /api/purchases/import-groups/[id]", handlePATCH);

async function handlePATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "inventory.purchases");
  if (feature) return feature;
  const incomingFeature = await requireFeature(auth.data.orgId, "inventory.incoming");
  if (incomingFeature) return incomingFeature;

  try {
    const { id } = await params;
    if (!IMPORT_GROUP_UUID.test(id)) return createErrorResponse("Lote de importación inválido", 400);
    const input = parseImportGroupAction(await request.json().catch(() => null));
    const deny = await requireModule(auth.data, "INVENTORY", input.action === "delete" ? "canDelete" : "canEdit", "INCOMING");
    if (deny) return deny;
    if (input.action === "confirm" && !(await getModulePermissions(auth.data, "INVENTORY", "INCOMING")).showCosts) {
      return createErrorResponse("Necesitás permiso de costos para confirmar la llegada", 403);
    }

    const data = await withTransaction((tx) => applyImportGroupAction(tx, auth.data, id, input, async () => {
      const denied = await requireFeature(auth.data.orgId, "finances.credit_cards");
      if (!denied) return;
      if (denied.status === 403) throw new ImportGroupError(CARDS_NOT_IN_PLAN, 403, true);
      const payload = await denied.json();
      throw new ImportGroupError(payload.error ?? "Error al verificar el acceso a tarjetas", denied.status);
    }));
    return Response.json({ data });
  } catch (error) {
    if (error instanceof ImportGroupError) return createErrorResponse(error.message, error.status, error.needsUpgrade);
    console.error("PATCH /api/purchases/import-groups/[id]:", error);
    return createErrorResponse("Error al administrar el lote", 500);
  }
}
