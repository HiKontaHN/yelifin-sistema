import { monitorRoute } from "@/lib/monitoring";
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuth, createErrorResponse, isAuthSuccess, requireFeature, requireModule } from "@/lib/auth";
import { isCalendarDate, todayInTimeZone } from "@/lib/date-utils";

const sql = neon(process.env.DATABASE_URL!);
const FEATURE = "finances.receivables_payables";

async function authFor(request: NextRequest, permission: "canView" | "canEdit") {
  const auth = await verifyAuth(request);
  if (!isAuthSuccess(auth)) return { response: createErrorResponse(auth.error, auth.status) } as const;
  const deny = await requireModule(auth.data, "FINANCES", permission, "ACCOUNTS");
  if (deny) return { response: deny } as const;
  const feature = await requireFeature(auth.data.orgId, FEATURE);
  if (feature) return { response: feature } as const;
  return { auth } as const;
}

export const GET = monitorRoute("GET /api/accounts-receivable", handleGET);
export const POST = monitorRoute("POST /api/accounts-receivable", handlePOST);

async function handleGET(request: NextRequest) {
  const checked = await authFor(request, "canView");
  if ("response" in checked) return checked.response;
  const search = request.nextUrl.searchParams.get("search")?.trim() || null;
  const includeCancelled = request.nextUrl.searchParams.get("include_cancelled") === "true";
  try {
    const data = await sql`
      SELECT ar.*,
        ar.start_date::text AS start_date,
        ar.due_date::text AS due_date,
        COALESCE(p.name, c.name) AS customer_name,
        COALESCE(SUM(arp.amount), 0) AS paid_amount
      FROM accounts_receivable ar
      LEFT JOIN customers c ON c.id = ar.customer_id
      LEFT JOIN people p ON p.id = ar.person_id
      LEFT JOIN accounts_receivable_payments arp ON arp.receivable_id = ar.id
      WHERE ar.org_id = ${checked.auth.data.orgId}
        AND (${includeCancelled} OR ar.status <> 'CANCELLED')
        AND (${search}::text IS NULL OR COALESCE(p.name, c.name) ILIKE ${"%" + (search ?? "") + "%"} OR ar.description ILIKE ${"%" + (search ?? "") + "%"})
      GROUP BY ar.id, p.name, c.name
      ORDER BY ar.status = 'PAID', ar.due_date NULLS LAST, ar.created_at DESC
    `;
    return Response.json({ data });
  } catch (error) {
    console.error("GET /api/accounts-receivable:", error);
    return createErrorResponse("Error al obtener cuentas por cobrar", 500);
  }
}

async function handlePOST(request: NextRequest) {
  const checked = await authFor(request, "canEdit");
  if ("response" in checked) return checked.response;
  try {
    const body = await request.json();
    const personId = body.person_id ? Number(body.person_id) : null;
    const customerId = body.customer_id ? Number(body.customer_id) : null;
    const amount = Number(body.original_amount);
    if ((!Number.isSafeInteger(customerId) || Number(customerId) <= 0) && (!Number.isSafeInteger(personId) || Number(personId) <= 0) || !Number.isFinite(amount) || amount <= 0) {
      return createErrorResponse("Persona y monto son requeridos", 400);
    }
    const startDate = body.start_date ?? todayInTimeZone(checked.auth.data.timezone);
    const dueDate = body.due_date || null;
    if (!isCalendarDate(startDate) || (dueDate !== null && !isCalendarDate(dueDate))) {
      return createErrorResponse("Fecha inválida", 400);
    }
    let resolvedCustomerId = customerId;
    if (personId) {
      const [person] = await sql`SELECT id, source_customer_id FROM people WHERE id = ${personId} AND org_id = ${checked.auth.data.orgId} AND is_active = TRUE`;
      if (!person) return createErrorResponse("Persona no encontrada", 404);
      resolvedCustomerId = person.source_customer_id ? Number(person.source_customer_id) : null;
    } else {
      const [customer] = await sql`SELECT id FROM customers WHERE id = ${customerId ?? 0} AND org_id = ${checked.auth.data.orgId}`;
      if (!customer) return createErrorResponse("Cliente no encontrado", 404);
    }
    const [row] = await sql`
      INSERT INTO accounts_receivable (
        org_id, customer_id, person_id, source_type, description, original_amount, outstanding_amount,
        currency, interest_rate, start_date, due_date, notes, created_by
      ) VALUES (
        ${checked.auth.data.orgId}, ${resolvedCustomerId}, ${personId}, ${body.source_type ?? "OTHER"},
        ${String(body.description ?? "Cuenta por cobrar").trim()}, ${amount}, ${amount},
        ${body.currency ?? "HNL"}, ${body.interest_rate ?? null}, ${startDate},
        ${dueDate}, ${body.notes ?? null}, ${checked.auth.data.userId}
      ) RETURNING *, start_date::text AS start_date, due_date::text AS due_date
    `;
    return Response.json({ data: row }, { status: 201 });
  } catch (error) {
    console.error("POST /api/accounts-receivable:", error);
    return createErrorResponse("Error al crear cuenta por cobrar", 500);
  }
}
