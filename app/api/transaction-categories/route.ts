import { monitorRoute } from "@/lib/monitoring";
// app/api/transaction-categories/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuthAndSubscription, createErrorResponse, isAuthSuccess, requireFeature, requireModule } from "@/lib/auth";
import { withTransaction } from "@/lib/db-transaction";

const sql = neon(process.env.DATABASE_URL!);

const VALID_TYPES = ["INCOME", "EXPENSE", "TRANSFER"] as const;
type TransactionType = (typeof VALID_TYPES)[number];

export const GET = monitorRoute("GET /api/transaction-categories", handleGET);
export const POST = monitorRoute("POST /api/transaction-categories", handlePOST);
export const PATCH = monitorRoute("PATCH /api/transaction-categories", handlePATCH);
export const DELETE = monitorRoute("DELETE /api/transaction-categories", handleDELETE);

async function handleGET(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.transactions");
  if (feature) return feature;
  // Leer: quien usa transacciones (para el <Select>) o quien administra
  // categorías en /settings/categories.
  const deny = await requireModule(auth.data, 'FINANCES', 'canView', 'TRANSACTIONS')
    && await requireModule(auth.data, 'ADMIN', 'canView', 'CATEGORIES');
  if (deny) return deny;

  try {
    const { orgId } = auth.data;
    const { searchParams } = new URL(request.url);
    const type   = searchParams.get("type");
    const search = searchParams.get("search")?.trim() || null;
    // status por defecto "active" — igual que el comportamiento de siempre,
    // para no romper a los consumidores que solo piden categorías para
    // llenar un <Select> (create/edit-transaction-modal, pay-credit-card-dialog).
    const status = searchParams.get("status") ?? "active";
    // page ausente = sin paginar, se devuelven todas las que matcheen (mismo
    // comportamiento de siempre) — solo pagina si el caller lo pide
    // explícitamente (la página de /settings/categories).
    const pageParam = searchParams.get("page");
    const page  = pageParam ? Math.max(1, Number(pageParam) || 1) : null;
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit")) || 20));

    if (type && !VALID_TYPES.includes(type as TransactionType)) {
      return createErrorResponse(
        "Tipo inválido. Debe ser INCOME, EXPENSE o TRANSFER",
        400
      );
    }
    if (!["active", "inactive", "all"].includes(status)) {
      return createErrorResponse("Estado inválido. Debe ser active, inactive o all", 400);
    }

    const isActiveFilter = status === "all" ? null : status === "active";

    const [{ count }] = await sql`
      SELECT COUNT(*)::int AS count
      FROM transaction_categories
      WHERE org_id  = ${orgId}
        AND (${type}::text IS NULL OR type = ${type})
        AND (${isActiveFilter}::boolean IS NULL OR is_active = ${isActiveFilter})
        AND (${search}::text IS NULL OR name ILIKE '%' || ${search} || '%')
    `;

    const categories = await sql`
      SELECT id, name, type, is_active, created_at, display_order
      FROM transaction_categories
      WHERE org_id  = ${orgId}
        AND (${type}::text IS NULL OR type = ${type})
        AND (${isActiveFilter}::boolean IS NULL OR is_active = ${isActiveFilter})
        AND (${search}::text IS NULL OR name ILIKE '%' || ${search} || '%')
      ORDER BY type, display_order NULLS LAST, name, id
      ${page ? sql`LIMIT ${limit} OFFSET ${(page - 1) * limit}` : sql``}
    `;

    return Response.json({
      data: categories,
      total: count,
      totalPages: page ? Math.ceil(count / limit) : 1,
    });
  } catch (error) {
    console.error("GET /api/transaction-categories:", error);
    return createErrorResponse("Error al obtener categorías", 500);
  }
}

async function handlePOST(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.custom_categories");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'ADMIN', 'canEdit', 'CATEGORIES');
  if (deny) return deny;

  try {
    const { userId, orgId } = auth.data;
    const body = await request.json();
    const { name, type } = body;

    if (!name || typeof name !== "string" || name.trim().length < 1) {
      return createErrorResponse("El nombre es requerido", 400);
    }

    if (!type) {
      return createErrorResponse("El tipo es requerido", 400);
    }

    if (!VALID_TYPES.includes(type as TransactionType)) {
      return createErrorResponse(
        "Tipo inválido. Debe ser INCOME, EXPENSE o TRANSFER",
        400
      );
    }

    const [category] = await sql`
      INSERT INTO transaction_categories (org_id, created_by, name, type)
      VALUES (${orgId}, ${userId}, ${name.trim()}, ${type})
      RETURNING *
    `;

    return Response.json({ data: category }, { status: 201 });
  } catch (error: any) {
    if (error.code === "23505") {
      return createErrorResponse(
        "Ya existe una categoría con ese nombre para este tipo",
        409
      );
    }
    console.error("POST /api/transaction-categories:", error);
    return createErrorResponse("Error al crear categoría", 500);
  }
}

async function handlePATCH(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.custom_categories");
  if (feature) return feature;
  const deny = await requireModule(auth.data, "ADMIN", "canEdit", "CATEGORIES");
  if (deny) return deny;

  const body = await request.json().catch(() => null);
  const type = body?.type;
  const ids: unknown = body?.ids;
  if (!VALID_TYPES.includes(type) || !Array.isArray(ids) || ids.length === 0
    || ids.some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
    return createErrorResponse("El orden de categorías no es válido", 400);
  }

  const { orgId, userId } = auth.data;
  try {
    const saved = await withTransaction(async (tx) => {
      const categories = await tx<{ id: string | number }>`
        SELECT id FROM transaction_categories
        WHERE org_id = ${orgId} AND type = ${type} AND is_active = TRUE
        ORDER BY id
        FOR UPDATE
      `;
      const activeIds = new Set(categories.map(({ id }) => Number(id)));
      if (activeIds.size !== ids.length || ids.some((id) => !activeIds.has(id))) return false;

      await tx`
        UPDATE transaction_categories AS category
        SET display_order = requested.position::integer, updated_by = ${userId}, updated_at = NOW()
        FROM unnest(${ids}::bigint[]) WITH ORDINALITY AS requested(id, position)
        WHERE category.id = requested.id AND category.org_id = ${orgId}
          AND category.type = ${type} AND category.is_active = TRUE
      `;
      return true;
    });

    if (!saved) return createErrorResponse("La lista de categorías cambió. Vuelve a abrir el orden e inténtalo de nuevo.", 409);
    return Response.json({ message: "Orden de categorías guardado" });
  } catch (error) {
    console.error("PATCH /api/transaction-categories:", error);
    return createErrorResponse("Error al guardar el orden de categorías", 500);
  }
}

async function handleDELETE(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.custom_categories");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'ADMIN', 'canDelete', 'CATEGORIES');
  if (deny) return deny;

  try {
    const { userId, orgId } = auth.data;
    const body = await request.json();
    const rawIds = body?.ids;

    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return createErrorResponse("Selecciona al menos una categoría", 400);
    }

    const ids = [...new Set(rawIds)];
    if (ids.length > 100 || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
      return createErrorResponse("La lista de categorías no es válida", 400);
    }

    const updated = await sql`
      UPDATE transaction_categories SET
        is_active  = FALSE,
        updated_at = NOW(),
        updated_by = ${userId}
      WHERE id      = ANY(${ids})
        AND org_id  = ${orgId}
      RETURNING id
    `;

    const updatedIds = new Set(updated.map((category) => Number(category.id)));
    const results = ids.map((id) => updatedIds.has(id)
      ? { id, success: true, message: "Categoría desactivada correctamente" }
      : { id, success: false, message: "Categoría no encontrada" });

    return Response.json({ results });
  } catch (error) {
    console.error("DELETE /api/transaction-categories:", error);
    return createErrorResponse("Error al inactivar categorías", 500);
  }
}
