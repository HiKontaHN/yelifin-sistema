import { monitorRoute } from "@/lib/monitoring";
// app/api/credit-cards/[id]/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuthAndSubscription, createErrorResponse, isAuthSuccess, requireFeature, requireModule } from "@/lib/auth";
import { getCreditCardCycleStart } from "@/lib/credit-card-cycle";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/credit-cards/[id]", handleGET);
export const PATCH = monitorRoute("PATCH /api/credit-cards/[id]", handlePATCH);
export const DELETE = monitorRoute("DELETE /api/credit-cards/[id]", handleDELETE);

async function handleGET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.credit_cards");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'FINANCES', 'canView', 'CREDIT_CARDS');
  if (deny) return deny;

  try {
    const { orgId, timezone } = auth.data;
    const { id } = await params;

    const [card] = await sql`
      SELECT
        id, public_id, name, last_four, credit_limit,
        statement_closing_day, payment_due_day,
        balance, balance_usd, is_active, created_at, updated_at
      FROM credit_cards
      WHERE id = ${Number(id)} AND org_id = ${orgId}
    `;

    if (!card) return createErrorResponse("Tarjeta no encontrada", 404);

    const closingDay = card.statement_closing_day as number | null;
    const cycleStart = getCreditCardCycleStart(closingDay, timezone);

    // Local and USD are independent buckets (mirrors balance / balance_usd):
    // USD charges must NOT leak into the local figure via amount_local.
    const [stmtTotals] = await sql`
      SELECT
        COALESCE(SUM(
          CASE WHEN type = 'CHARGE' AND currency != 'USD' THEN amount ELSE 0 END
        ), 0) AS statement_balance_local,
        COALESCE(SUM(
          CASE WHEN type = 'CHARGE' AND currency = 'USD' THEN amount ELSE 0 END
        ), 0) AS statement_balance_usd
      FROM credit_card_transactions
      WHERE credit_card_id = ${Number(id)}
        AND org_id       = ${orgId}
        AND effective_date >= ${cycleStart}::date
    `;

    return Response.json({
      data: {
        ...card,
        statement_balance_local: Number(stmtTotals.statement_balance_local),
        statement_balance_usd:   Number(stmtTotals.statement_balance_usd),
        cycle_start:             cycleStart,
      },
    });
  } catch (error) {
    console.error("GET /api/credit-cards/[id]:", error);
    return createErrorResponse("Error al obtener tarjeta", 500);
  }
}

async function handlePATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.credit_cards");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'FINANCES', 'canEdit', 'CREDIT_CARDS');
  if (deny) return deny;

  try {
    const { userId, orgId } = auth.data;
    const { id } = await params;
    const body = await request.json();

    const [existing] = await sql`
      SELECT id FROM credit_cards WHERE id = ${Number(id)} AND org_id = ${orgId}
    `;
    if (!existing) return createErrorResponse("Tarjeta no encontrada", 404);

    const {
      name,
      last_four,
      credit_limit,
      statement_closing_day,
      payment_due_day,
      is_active,
    } = body;

    const [updated] = await sql`
      UPDATE credit_cards SET
        name                  = COALESCE(${name?.trim() ?? null}, name),
        last_four             = COALESCE(${last_four ?? null}, last_four),
        credit_limit          = COALESCE(${credit_limit !== undefined ? Number(credit_limit) : null}, credit_limit),
        statement_closing_day = COALESCE(${statement_closing_day ?? null}, statement_closing_day),
        payment_due_day       = COALESCE(${payment_due_day ?? null}, payment_due_day),
        is_active             = COALESCE(${is_active ?? null}, is_active),
        updated_by            = ${userId},
        updated_at            = NOW()
      WHERE id = ${Number(id)} AND org_id = ${orgId}
      RETURNING *
    `;

    return Response.json({ data: updated });
  } catch (error: any) {
    if (error.code === "23505")
      return createErrorResponse("Ya existe una tarjeta con ese nombre", 409);
    console.error("PATCH /api/credit-cards/[id]:", error);
    return createErrorResponse("Error al actualizar tarjeta", 500);
  }
}

async function handleDELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.credit_cards");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'FINANCES', 'canDelete', 'CREDIT_CARDS');
  if (deny) return deny;

  try {
    const { userId, orgId } = auth.data;
    const { id } = await params;

    const [card] = await sql`
      SELECT id, balance, balance_usd FROM credit_cards
      WHERE id = ${Number(id)} AND org_id = ${orgId}
    `;
    if (!card) return createErrorResponse("Tarjeta no encontrada", 404);

    if (Number(card.balance) !== 0 || Number(card.balance_usd) !== 0)
      return createErrorResponse("No se puede eliminar una tarjeta con saldo pendiente", 400);

    // Soft delete
    await sql`
      UPDATE credit_cards SET is_active = FALSE, updated_by = ${userId}, updated_at = NOW()
      WHERE id = ${Number(id)} AND org_id = ${orgId}
    `;

    return Response.json({ message: "Tarjeta eliminada" });
  } catch (error) {
    console.error("DELETE /api/credit-cards/[id]:", error);
    return createErrorResponse("Error al eliminar tarjeta", 500);
  }
}
