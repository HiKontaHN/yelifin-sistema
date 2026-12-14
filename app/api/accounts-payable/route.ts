import { monitorRoute } from "@/lib/monitoring";
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuth, createErrorResponse, isAuthSuccess, requireFeature, requireModule } from "@/lib/auth";
import { withTransaction } from "@/lib/db-transaction";
import { addCalendarDays, isCalendarDate, todayInTimeZone, type CalendarDate } from "@/lib/date-utils";

const sql = neon(process.env.DATABASE_URL!);
const FEATURE = "finances.receivables_payables";

const FREQUENCIES = ["WEEKLY", "BIWEEKLY", "MONTHLY", "ONCE"] as const;
const TERM_UNITS = ["DAYS", "WEEKS", "MONTHS"] as const;
const INTEREST_PERIODS = ["NONE", "ANNUAL", "MONTHLY", "WEEKLY"] as const;
const ACCOUNT_TYPES = ["SUPPLIER_CREDIT", "BANK_LOAN", "CREDIT_CARD", "PERSONAL_LOAN", "OTHER"] as const;

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function firstAutoPaymentDate(day: number, timezone: string): CalendarDate {
  const today = todayInTimeZone(timezone);
  let [year, month] = today.split("-").map(Number);
  const build = () => `${year}-${String(month).padStart(2, "0")}-${String(Math.min(day, daysInMonth(year, month))).padStart(2, "0")}` as CalendarDate;
  let candidate = build();
  if (candidate < today) {
    if (month === 12) { year += 1; month = 1; } else { month += 1; }
    candidate = build();
  }
  return candidate;
}

function calculatePlan(amount: number, frequency: string, termUnit: string, termCount: number, rate: number, interestPeriod: string, manualInstallment = 0) {
  const durationDays = termUnit === "DAYS" ? termCount : termUnit === "WEEKS" ? termCount * 7 : termCount * 30;
  const durationMonths = durationDays / 30;
  const durationWeeks = durationDays / 7;
  const periods = frequency === "WEEKLY" ? Math.max(1, Math.ceil(durationWeeks)) : frequency === "BIWEEKLY" ? Math.max(1, Math.ceil(durationWeeks / 2)) : frequency === "MONTHLY" ? Math.max(1, Math.ceil(durationMonths)) : 1;
  const interestBase = interestPeriod === "ANNUAL" ? durationMonths / 12 : interestPeriod === "MONTHLY" ? durationMonths : interestPeriod === "WEEKLY" ? durationWeeks : 0;
  const calculatedInterest = Math.round(amount * (rate / 100) * interestBase * 100) / 100;
  const calculatedTotal = Math.round((amount + calculatedInterest) * 100) / 100;
  const totalPayable = manualInstallment > 0 ? Math.round(manualInstallment * periods * 100) / 100 : calculatedTotal;
  const totalInterest = manualInstallment > 0 ? Math.round((totalPayable - amount) * 100) / 100 : calculatedInterest;
  const calculatedInstallment = Math.round((calculatedTotal / periods) * 100) / 100;
  return { durationDays, periods, totalInterest, totalPayable, installmentAmount: manualInstallment > 0 ? manualInstallment : calculatedInstallment };
}

async function authFor(request: NextRequest, permission: "canView" | "canEdit") {
  const auth = await verifyAuth(request);
  if (!isAuthSuccess(auth)) return { response: createErrorResponse(auth.error, auth.status) } as const;
  const deny = await requireModule(auth.data, "FINANCES", permission, "ACCOUNTS");
  if (deny) return { response: deny } as const;
  const feature = await requireFeature(auth.data.orgId, FEATURE);
  if (feature) return { response: feature } as const;
  return { auth } as const;
}

export const GET = monitorRoute("GET /api/accounts-payable", handleGET);
export const POST = monitorRoute("POST /api/accounts-payable", handlePOST);

async function handleGET(request: NextRequest) {
  const checked = await authFor(request, "canView");
  if ("response" in checked) return checked.response;
  const search = request.nextUrl.searchParams.get("search")?.trim() || null;
  const includeCancelled = request.nextUrl.searchParams.get("include_cancelled") === "true";
  try {
    const data = await sql`
      SELECT ap.*,
        ap.start_date::text AS start_date,
        ap.due_date::text AS due_date,
        ap.auto_payment_next_date::text AS auto_payment_next_date,
        e.name AS entity_name, e.entity_type,
        COALESCE(SUM(app.amount), 0) AS paid_amount
      FROM accounts_payable ap
      JOIN financial_entities e ON e.id = ap.entity_id
      LEFT JOIN accounts_payable_payments app ON app.payable_id = ap.id
      WHERE ap.org_id = ${checked.auth.data.orgId}
        AND (${includeCancelled} OR ap.status <> 'CANCELLED')
        AND (${search}::text IS NULL OR e.name ILIKE ${"%" + (search ?? "") + "%"} OR ap.description ILIKE ${"%" + (search ?? "") + "%"})
      GROUP BY ap.id, e.name, e.entity_type
      ORDER BY ap.status = 'PAID', ap.due_date NULLS LAST, ap.created_at DESC
    `;
    return Response.json({ data });
  } catch (error) {
    console.error("GET /api/accounts-payable:", error);
    return createErrorResponse("Error al obtener cuentas por pagar", 500);
  }
}

async function handlePOST(request: NextRequest) {
  const checked = await authFor(request, "canEdit");
  if ("response" in checked) return checked.response;
  try {
    const body = await request.json();
    const entityId = Number(body.entity_id);
    const amount = Number(body.original_amount);
    const frequency = String(body.payment_frequency ?? "MONTHLY");
    const termUnit = String(body.term_unit ?? "MONTHS");
    const termCount = Number(body.term_count ?? 1);
    const interestPeriod = String(body.interest_period ?? "NONE");
    const interestRate = Number(body.interest_rate ?? 0);
    const manualInstallment = Number(body.installment_amount ?? 0);
    const autoPaymentEnabled = body.auto_payment_enabled === true;
    const autoPaymentAccountId = body.auto_payment_account_id ? Number(body.auto_payment_account_id) : null;
    const autoPaymentDay = body.auto_payment_day ? Number(body.auto_payment_day) : null;
    const accountType = String(body.account_type ?? "OTHER");
    const description = String(body.description ?? "Cuenta por pagar").trim();
    if (!Number.isSafeInteger(entityId) || entityId <= 0 || !Number.isFinite(amount) || amount <= 0) {
      return createErrorResponse("Entidad y monto son requeridos", 400);
    }
    if (!ACCOUNT_TYPES.includes(accountType as any) || !description || !FREQUENCIES.includes(frequency as any) || !TERM_UNITS.includes(termUnit as any) || !INTEREST_PERIODS.includes(interestPeriod as any) || !Number.isInteger(termCount) || termCount <= 0 || !Number.isFinite(interestRate) || interestRate < 0 || !Number.isFinite(manualInstallment) || manualInstallment < 0) {
      return createErrorResponse("Configuración de financiamiento inválida", 400);
    }
    if (autoPaymentEnabled && (!Number.isSafeInteger(autoPaymentAccountId) || !Number.isInteger(autoPaymentDay) || Number(autoPaymentDay) < 1 || Number(autoPaymentDay) > 31)) {
      return createErrorResponse("Selecciona la cuenta y un día del mes válido", 400);
    }
    const [entity] = await sql`SELECT id FROM financial_entities WHERE id = ${entityId} AND org_id = ${checked.auth.data.orgId} AND is_active = TRUE`;
    if (!entity) return createErrorResponse("Entidad no encontrada", 404);
    if (autoPaymentEnabled) {
      const [autoAccount] = await sql`SELECT id FROM accounts WHERE id = ${autoPaymentAccountId} AND org_id = ${checked.auth.data.orgId} AND is_active = TRUE`;
      if (!autoAccount) return createErrorResponse("Cuenta para abonos automáticos no encontrada", 404);
    }
    const startDate = String(body.start_date ?? todayInTimeZone(checked.auth.data.timezone));
    if (!isCalendarDate(startDate)) return createErrorResponse("Fecha inicial inválida", 400);
    const plan = calculatePlan(amount, frequency, termUnit, termCount, interestRate, interestPeriod, manualInstallment);
    if (manualInstallment > 0 && plan.totalPayable < amount) {
      return createErrorResponse("La cuota manual no puede generar un total menor al monto original", 400);
    }
    const dueDate = body.due_date ?? addCalendarDays(startDate, plan.durationDays);
    if (!isCalendarDate(dueDate)) return createErrorResponse("Fecha de vencimiento inválida", 400);
    const row = await withTransaction(async (tx) => {
      const [payable] = await tx`
        INSERT INTO accounts_payable (
          org_id, entity_id, account_type, description, original_amount, outstanding_amount,
          currency, interest_rate, start_date, due_date, notes, created_by,
          payment_frequency, term_unit, term_count, interest_period, total_interest,
          total_payable, installment_count, installment_amount, principal_outstanding,
          auto_payment_enabled, auto_payment_account_id, auto_payment_day, auto_payment_next_date
        ) VALUES (
          ${checked.auth.data.orgId}, ${entityId}, ${accountType},
          ${description}, ${amount}, ${plan.totalPayable},
          ${body.currency ?? "HNL"}, ${interestRate || null}, ${startDate}, ${dueDate}, ${body.notes ?? null}, ${checked.auth.data.userId},
          ${frequency}, ${termUnit}, ${termCount}, ${interestPeriod}, ${plan.totalInterest},
          ${plan.totalPayable}, ${plan.periods}, ${plan.installmentAmount}, ${amount},
          ${autoPaymentEnabled}, ${autoPaymentAccountId}, ${autoPaymentDay}, ${autoPaymentEnabled && autoPaymentDay ? firstAutoPaymentDate(autoPaymentDay, checked.auth.data.timezone) : null}
        ) RETURNING *, start_date::text AS start_date, due_date::text AS due_date, auto_payment_next_date::text AS auto_payment_next_date
      `;
      for (let index = 1; index <= plan.periods; index += 1) {
        const stepDays = frequency === "WEEKLY" ? index * 7 : frequency === "BIWEEKLY" ? index * 14 : frequency === "MONTHLY" ? index * 30 : plan.durationDays;
        const installmentAmount = plan.installmentAmount;
        await tx`
          INSERT INTO accounts_payable_installments (payable_id, installment_number, due_date, amount)
          VALUES (${payable.id}, ${index}, ${addCalendarDays(startDate, Math.min(stepDays, plan.durationDays))}, ${Math.round(installmentAmount * 100) / 100})
        `;
      }
      return payable;
    });
    return Response.json({ data: row }, { status: 201 });
  } catch (error) {
    console.error("POST /api/accounts-payable:", error);
    return createErrorResponse("Error al crear cuenta por pagar", 500);
  }
}
