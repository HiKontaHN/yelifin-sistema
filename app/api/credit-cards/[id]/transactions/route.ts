import { monitorRoute } from "@/lib/monitoring";
// app/api/credit-cards/[id]/transactions/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuthAndSubscription, createErrorResponse, isAuthSuccess, requireFeature, requireModule } from "@/lib/auth";
import { getCalendarBounds } from "@/lib/date-bounds";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/credit-cards/[id]/transactions", handleGET);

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
    const { searchParams } = new URL(request.url);

    const { startDate, endDate } = getCalendarBounds(searchParams, timezone);

    const [card] = await sql`
      SELECT id FROM credit_cards WHERE id = ${Number(id)} AND org_id = ${orgId}
    `;
    if (!card) return createErrorResponse("Tarjeta no encontrada", 404);

    const transactions = await sql`
      SELECT
        cct.id,
        cct.type,
        cct.description,
        cct.amount,
        cct.currency,
        cct.exchange_rate,
        cct.amount_local,
        cct.category,
        cct.sale_id,
        cct.purchase_batch_id,
        cct.account_transaction_id,
        cct.effective_date::text AS effective_date,
        cct.occurred_at,
        cct.created_at,
        s.sale_number,
        a.name AS account_name
      FROM credit_card_transactions cct
      LEFT JOIN sales s ON s.id = cct.sale_id
      LEFT JOIN transactions t ON t.id = cct.account_transaction_id
      LEFT JOIN accounts a ON a.id = t.account_id
      WHERE cct.credit_card_id = ${Number(id)}
        AND cct.org_id = ${orgId}
        AND cct.effective_date >= ${startDate}::date
        AND cct.effective_date <  ${endDate}::date
      ORDER BY cct.effective_date DESC, cct.id DESC
      LIMIT 500
    `;

    const [totals] = await sql`
      SELECT
        COALESCE(SUM(CASE WHEN type = 'CHARGE'  AND currency != 'USD' THEN amount ELSE 0 END), 0) AS total_charges_local,
        COALESCE(SUM(CASE WHEN type = 'CHARGE'  AND currency = 'USD'  THEN amount ELSE 0 END), 0) AS total_charges_usd,
        COALESCE(SUM(CASE WHEN type = 'PAYMENT' AND currency != 'USD' THEN amount ELSE 0 END), 0) AS total_payments_local,
        COALESCE(SUM(CASE WHEN type = 'PAYMENT' AND currency = 'USD'  THEN amount ELSE 0 END), 0) AS total_payments_usd,
        COUNT(*)::int AS total_count
      FROM credit_card_transactions
      WHERE credit_card_id = ${Number(id)}
        AND org_id = ${orgId}
        AND effective_date >= ${startDate}::date
        AND effective_date <  ${endDate}::date
    `;

    return Response.json({
      data: transactions,
      totals: {
        charges_local: Number(totals.total_charges_local),
        charges_usd: Number(totals.total_charges_usd),
        payments_local: Number(totals.total_payments_local),
        payments_usd: Number(totals.total_payments_usd),
        count: Number(totals.total_count),
      },
    });
  } catch (error) {
    console.error("GET /api/credit-cards/[id]/transactions:", error);
    return createErrorResponse("Error al obtener movimientos", 500);
  }
}
