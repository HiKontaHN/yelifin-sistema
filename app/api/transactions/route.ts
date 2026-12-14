import { monitorRoute } from "@/lib/monitoring";
// app/api/transactions/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuthAndSubscription, createErrorResponse, isAuthSuccess, requireFeature, requireModule, verifyResourceLimit } from "@/lib/auth";
import { getCalendarBounds } from "@/lib/date-bounds";
import { withTransaction } from "@/lib/db-transaction";
import { resolveBusinessDateInput, todayInTimeZone } from "@/lib/date-utils";

import { CARDS_NOT_IN_PLAN } from "@/lib/plan-messages";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/transactions", handleGET);
export const POST = monitorRoute("POST /api/transactions", handlePOST);

async function handleGET(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.transactions");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'FINANCES', 'canView', 'TRANSACTIONS');
  if (deny) return deny;

  try {
    const { orgId, timezone } = auth.data;
    const { searchParams } = new URL(request.url);

    const accountId = searchParams.get("account_id");
    const type      = searchParams.get("type") || null; // INCOME | EXPENSE | TRANSFER | null
    const search    = searchParams.get("search")?.trim() || null;

    const { startDate, endDate } = getCalendarBounds(searchParams, timezone);
    const limit = search ? 1000 : 500;

    const transactions = await sql`
      SELECT
        t.id,
        t.type,
        t.amount,
        t.category,
        t.description,
        t.reference_type,
        t.reference_id,
        t.effective_date::text AS effective_date,
        t.occurred_at,
        t.created_at,
        t.deleted_at,
        a.id   AS account_id,
        a.name AS account_name,
        a.type AS account_type,
        ta.id   AS to_account_id,
        ta.name AS to_account_name
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      LEFT JOIN accounts ta ON ta.id = t.to_account_id
      WHERE t.org_id = ${orgId}
        ${search ? sql`` : sql`AND t.effective_date >= ${startDate}::date AND t.effective_date < ${endDate}::date`}
        ${search ? sql`AND t.description ILIKE ${"%" + search + "%"}` : sql``}
        ${accountId ? sql`AND (t.account_id = ${Number(accountId)} OR t.to_account_id = ${Number(accountId)})` : sql``}
        ${type ? sql`AND t.type = ${type}` : sql``}
      ORDER BY t.effective_date DESC, t.id DESC
      LIMIT ${limit}
    `;

    const [totals] = await sql`
      SELECT
        COALESCE(SUM(CASE WHEN type = 'INCOME'   THEN amount ELSE 0 END), 0) AS total_income,
        COALESCE(SUM(CASE WHEN type = 'EXPENSE'  THEN amount ELSE 0 END), 0) AS total_expense,
        COALESCE(SUM(CASE WHEN type = 'TRANSFER' THEN amount ELSE 0 END), 0) AS total_transfer,
        COUNT(*)::int AS total_count
      FROM transactions t
      WHERE t.org_id = ${orgId}
        AND t.deleted_at IS NULL
        ${search ? sql`` : sql`AND t.effective_date >= ${startDate}::date AND t.effective_date < ${endDate}::date`}
        ${search ? sql`AND t.description ILIKE ${"%" + search + "%"}` : sql``}
        ${accountId ? sql`AND (t.account_id = ${Number(accountId)} OR t.to_account_id = ${Number(accountId)})` : sql``}
    `;

    return Response.json({
      data: transactions,
      totals: {
        income: Number(totals.total_income),
        expense: Number(totals.total_expense),
        transfer: Number(totals.total_transfer),
        count: Number(totals.total_count),
      },
    });
  } catch (error) {
    console.error(" GET /api/transactions:", error);
    return createErrorResponse("Error al obtener transacciones", 500);
  }
}

async function handlePOST(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "finances.transactions");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'FINANCES', 'canEdit', 'TRANSACTIONS');
  if (deny) return deny;

  const limit = await verifyResourceLimit(auth.data.orgId, "transactions");
  if (!limit.withinLimit) {
    return createErrorResponse(limit.error ?? "Límite alcanzado", limit.status, "needsUpgrade" in limit ? !!limit.needsUpgrade : false);
  }

  try {
    const { userId, orgId } = auth.data;
    const body = await request.json();
    const {
      type, account_id, to_account_id, amount,
      category, description, occurred_at, effective_date,
      reference_type, reference_id,
      create_receivable, customer_id, person_id, due_date,
      // Tarjeta de crédito (solo para EXPENSE)
      credit_card_id, currency, exchange_rate,
    } = body;

    if (!type || !["INCOME", "EXPENSE", "TRANSFER"].includes(type))
      return createErrorResponse("Tipo de transacción inválido", 400);
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0)
      return createErrorResponse("El monto debe ser mayor a 0", 400);

    const isCreditCardExpense = type === "EXPENSE" && !!credit_card_id;
    if (isCreditCardExpense) {
      const creditCardsFeature = await requireFeature(orgId, "finances.credit_cards");
      if (creditCardsFeature) return creditCardsFeature.status === 403 ? createErrorResponse(CARDS_NOT_IN_PLAN, 403, true) : creditCardsFeature;
    }
    const sourceAccountId = account_id === undefined || account_id === null
      ? null
      : Number(account_id);
    const destinationAccountId = to_account_id === undefined || to_account_id === null
      ? null
      : Number(to_account_id);

    if (!isCreditCardExpense && (!Number.isSafeInteger(sourceAccountId) || Number(sourceAccountId) <= 0))
      return createErrorResponse("La cuenta es requerida", 400);
    if (type === "TRANSFER" && (!Number.isSafeInteger(destinationAccountId) || Number(destinationAccountId) <= 0))
      return createErrorResponse("La cuenta destino es requerida", 400);
    if (type === "TRANSFER" && sourceAccountId === destinationAccountId)
      return createErrorResponse("Las cuentas deben ser diferentes", 400);

    const transactionTime = resolveBusinessDateInput(effective_date, occurred_at, auth.data.timezone);
    if (!transactionTime) return createErrorResponse("Fecha inválida", 400);
    const now = new Date();
    const effectiveDate = transactionTime.date ?? todayInTimeZone(auth.data.timezone, now);
    const occurredAt = transactionTime.timestamp ?? now.toISOString();
    const createReceivable = create_receivable === true;
    const receivablePersonId = Number(person_id);
    if (createReceivable && type !== "EXPENSE")
      return createErrorResponse("Una cuenta por cobrar desde transacciones debe ser un egreso", 400);
    if (createReceivable && (!Number.isSafeInteger(receivablePersonId) || receivablePersonId <= 0))
      return createErrorResponse("La persona es requerida para la cuenta por cobrar", 400);

    // ── Egreso con tarjeta de crédito ──────────────────────────────────
    if (isCreditCardExpense) {
      const cardId = Number(credit_card_id);
      if (!Number.isSafeInteger(cardId) || cardId <= 0)
        return createErrorResponse("Tarjeta no encontrada", 404);
      const isUsd = currency === "USD";
      const rateNum = isUsd ? Number(exchange_rate) : null;
      if (isUsd && (!Number.isFinite(rateNum) || Number(rateNum) <= 0))
        return createErrorResponse("La tasa de cambio es requerida para cargos en USD", 400);
      const amountLocal = isUsd ? amt * Number(rateNum) : amt;

      const result = await withTransaction(async (tx) => {
        let receivablePerson: { id: number; source_customer_id: number | null; currency: string } | null = null;
        if (createReceivable) {
          const [person] = await tx<{ id: number; source_customer_id: number | null; currency: string }>`
            SELECT p.id, p.source_customer_id, o.currency
            FROM people p
            JOIN organizations o ON o.id = p.org_id
            WHERE p.id = ${receivablePersonId} AND p.org_id = ${orgId} AND p.is_active = TRUE
          `;
          if (!person) return { ok: false as const, error: "Persona no encontrada", status: 404 as const };
          receivablePerson = person;
        }

        const [card] = await tx`
          SELECT id FROM credit_cards
          WHERE id = ${cardId} AND org_id = ${orgId} AND is_active = TRUE
          FOR UPDATE
        `;
        if (!card) return { ok: false as const, error: "Tarjeta no encontrada", status: 404 as const };

        const [ccTxn] = await tx`
          INSERT INTO credit_card_transactions (
            org_id, created_by, credit_card_id, type, description,
            amount, currency, exchange_rate, amount_local, category, effective_date, occurred_at
          ) VALUES (
            ${orgId}, ${userId}, ${cardId}, 'CHARGE',
            ${description ?? null},
            ${amt}, ${currency ?? "LOCAL"}, ${rateNum}, ${amountLocal},
            ${category ?? null}, ${effectiveDate},
            ${occurredAt}
          )
          RETURNING id
        `;

        if (isUsd) {
          await tx`UPDATE credit_cards SET balance_usd = balance_usd + ${amt}, updated_at = NOW(), updated_by = ${userId} WHERE id = ${cardId} AND org_id = ${orgId}`;
        } else {
          await tx`UPDATE credit_cards SET balance = balance + ${amt}, updated_at = NOW(), updated_by = ${userId} WHERE id = ${cardId} AND org_id = ${orgId}`;
        }

        if (receivablePerson) {
          const [receivable] = await tx`
            INSERT INTO accounts_receivable (
              org_id, customer_id, person_id, source_type, source_id, description,
              original_amount, outstanding_amount, currency, start_date, due_date, created_by
            ) VALUES (
              ${orgId}, ${receivablePerson.source_customer_id}, ${receivablePerson.id}, 'CREDIT_CARD_TRANSACTION', ${ccTxn.id},
              ${description ?? "Cuenta por cobrar"}, ${amountLocal}, ${amountLocal}, ${receivablePerson.currency},
              ${effectiveDate}, ${due_date ?? null}, ${userId}
            ) RETURNING id
          `;
          return { ok: true as const, id: Number(ccTxn.id), receivableId: Number(receivable.id) };
        }

        return { ok: true as const, id: Number(ccTxn.id), receivableId: null };
      });

      if (!result.ok) return createErrorResponse(result.error, result.status);

      return Response.json(
        { message: "Cargo a tarjeta registrado", data: { id: result.id, receivableId: result.receivableId } },
        { status: 201 }
      );
    }

    // ── Transacción normal (cuenta) ────────────────────────────────────
    const VALID_REF_TYPES = ["SALE", "PURCHASE", "SUPPLY_PURCHASE", "EVENT", "OTHER", "CREDIT_CARD_PAYMENT", "RECEIVABLE"];
    const refType = createReceivable ? "RECEIVABLE" : reference_type && VALID_REF_TYPES.includes(reference_type)
      ? reference_type
      : "OTHER";
    const refId = createReceivable ? null : reference_id ? Number(reference_id) : null;

    const result = await withTransaction(async (tx) => {
      const accountIds = type === "TRANSFER"
        ? [Number(sourceAccountId), Number(destinationAccountId)].sort((a, b) => a - b)
        : [Number(sourceAccountId)];
      const lockedAccounts = [] as Array<{ id: number; is_active: boolean }>;

      for (const accountId of accountIds) {
        const [lockedAccount] = await tx<{ id: number; is_active: boolean }>`
          SELECT id, is_active FROM accounts
          WHERE id = ${accountId} AND org_id = ${orgId}
          FOR UPDATE
        `;
        if (lockedAccount) lockedAccounts.push(lockedAccount);
      }

      const sourceAccount = lockedAccounts.find((account) => Number(account.id) === sourceAccountId);
      if (!sourceAccount?.is_active)
        return { ok: false as const, error: "Cuenta no encontrada", status: 404 as const };

      if (type === "TRANSFER") {
        const destinationAccount = lockedAccounts.find((account) => Number(account.id) === destinationAccountId);
        if (!destinationAccount?.is_active)
          return { ok: false as const, error: "Cuenta destino no encontrada", status: 404 as const };
      }

      let receivableCustomerId: number | null = null;
      if (createReceivable) {
        const [person] = await tx`
          SELECT id, source_customer_id FROM people
          WHERE id = ${receivablePersonId} AND org_id = ${orgId} AND is_active = TRUE
        `;
        if (!person) return { ok: false as const, error: "Persona no encontrada", status: 404 as const };
        receivableCustomerId = person.source_customer_id ? Number(person.source_customer_id) : null;
      }

      const [transaction] = await tx`
        INSERT INTO transactions (
          org_id, created_by, type, account_id, to_account_id,
          amount, category, description,
          reference_type, reference_id, effective_date, occurred_at
        ) VALUES (
          ${orgId}, ${userId}, ${type}, ${sourceAccountId}, ${type === "TRANSFER" ? destinationAccountId : null},
          ${amt}, ${category ?? null}, ${description ?? null},
          ${refType}, ${refId}, ${effectiveDate}, ${occurredAt}
        )
        RETURNING id
      `;

      if (type === "INCOME") {
        await tx`UPDATE accounts SET balance = balance + ${amt}, updated_by = ${userId} WHERE id = ${sourceAccountId} AND org_id = ${orgId}`;
      } else if (type === "EXPENSE") {
        await tx`UPDATE accounts SET balance = balance - ${amt}, updated_by = ${userId} WHERE id = ${sourceAccountId} AND org_id = ${orgId}`;
      } else {
        await tx`UPDATE accounts SET balance = balance - ${amt}, updated_by = ${userId} WHERE id = ${sourceAccountId}      AND org_id = ${orgId}`;
        await tx`UPDATE accounts SET balance = balance + ${amt}, updated_by = ${userId} WHERE id = ${destinationAccountId} AND org_id = ${orgId}`;
      }

      if (createReceivable) {
        const [receivable] = await tx`
          INSERT INTO accounts_receivable (
            org_id, customer_id, person_id, source_type, source_id, description,
            original_amount, outstanding_amount, currency, start_date, due_date, created_by
          ) VALUES (
            ${orgId}, ${receivableCustomerId}, ${receivablePersonId}, 'PERSONAL_LOAN', ${transaction.id},
            ${description ?? "Cuenta por cobrar"}, ${amt}, ${amt}, 'HNL', ${effectiveDate}, ${due_date ?? null}, ${userId}
          ) RETURNING id
        `;
        await tx`UPDATE transactions SET reference_id = ${receivable.id} WHERE id = ${transaction.id} AND org_id = ${orgId}`;
        return { ok: true as const, id: Number(transaction.id), receivableId: Number(receivable.id) };
      }

      return { ok: true as const, id: Number(transaction.id) };
    });

    if (!result.ok) return createErrorResponse(result.error, result.status);

    return Response.json(
      { message: "Transacción registrada", data: { id: result.id } },
      { status: 201 }
    );
  } catch (error) {
    console.error(" POST /api/transactions:", error);
    return createErrorResponse("Error al registrar transacción", 500);
  }
}
