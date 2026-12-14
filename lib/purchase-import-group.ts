import { todayInTimeZone } from "@/lib/date-utils";
import { INVENTORY_PURCHASE_CATEGORY } from "@/lib/seed-default-categories";
import type { TransactionSql } from "@/lib/db-transaction";
import { MAX_IMPORT_ROWS } from "@/lib/import-labels";

export const IMPORT_GROUP_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ImportGroupError extends Error {
  constructor(message: string, readonly status = 400, readonly needsUpgrade = false) {
    super(message);
  }
}

type ImportGroupRow = { id: number; shipping: number };
type ImportGroupAction = {
  action: "confirm" | "delete";
  rows: ImportGroupRow[];
  shippingTotal: number;
  accountId: number | null;
  cardId: number | null;
};

function positiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function parseImportGroupAction(body: unknown): ImportGroupAction {
  if (typeof body !== "object" || body === null) throw new ImportGroupError("Solicitud inválida");
  const { action, rows, shipping_account_id: accountId, shipping_credit_card_id: cardId } = body as Record<string, unknown>;
  if (action !== "confirm" && action !== "delete") throw new ImportGroupError("Acción de lote inválida");
  if (!Array.isArray(rows) || rows.length === 0) throw new ImportGroupError("Seleccioná al menos una compra del lote");
  if (rows.length > MAX_IMPORT_ROWS) throw new ImportGroupError("La selección supera el máximo de compras por lote");
  const selections = new Set<number>();
  let totalCents = 0;
  const parsedRows = rows.map((row: unknown) => {
    if (typeof row !== "object" || row === null) throw new ImportGroupError("Compra seleccionada inválida");
    const { id, shipping = 0 } = row as Record<string, unknown>;
    if (!positiveId(id) || selections.has(id)) throw new ImportGroupError("Compra seleccionada inválida o repetida");
    selections.add(id);
    if (action === "delete") return { id, shipping: 0 };
    if (typeof shipping !== "number" || !Number.isFinite(shipping) || shipping < 0 || shipping > 9_999_999_999.99) {
      throw new ImportGroupError("Ingresá un costo de envío válido para cada compra");
    }
    const cents = Math.round(shipping * 100);
    if (Math.abs(shipping * 100 - cents) > 0.001) throw new ImportGroupError("El envío admite hasta dos decimales");
    totalCents += cents;
    return { id, shipping: cents / 100 };
  });
  if (totalCents > 999_999_999_999) throw new ImportGroupError("El total de envío supera el monto permitido");
  const hasOneSource = (positiveId(accountId) && cardId == null) || (positiveId(cardId) && accountId == null);
  if (totalCents > 0 && !hasOneSource) {
    throw new ImportGroupError("Elegí una cuenta o tarjeta para pagar el total del envío");
  }
  return {
    action,
    rows: parsedRows,
    shippingTotal: totalCents / 100,
    accountId: totalCents > 0 && positiveId(accountId) ? accountId : null,
    cardId: totalCents > 0 && positiveId(cardId) ? cardId : null,
  };
}

export async function applyImportGroupAction(
  tx: TransactionSql,
  { orgId, userId, timezone }: { orgId: number; userId: number; timezone: string },
  importBatchId: string,
  input: ImportGroupAction,
  authorizeCards: () => Promise<void>,
) {
  const ids = input.rows.map((row) => row.id);
  const locked = await tx<{ id: number; status: string; shipping: string | number }>`
    SELECT id, status, shipping FROM purchase_batches
    WHERE org_id = ${orgId} AND import_batch_id = ${importBatchId} AND id = ANY(${ids}::bigint[])
    ORDER BY id
    FOR UPDATE
  `;
  if (locked.length !== ids.length || locked.some((purchase) => purchase.status !== "PENDING")) {
    throw new ImportGroupError("La selección cambió. Volvé a elegir las compras pendientes de este lote.", 409);
  }

  if (input.action === "delete") {
    const [cardFunding] = await tx<{ linked: boolean }>`
      SELECT EXISTS (
        SELECT 1 FROM credit_card_transactions
        WHERE org_id = ${orgId} AND purchase_batch_id = ANY(${ids}::bigint[]) AND type = 'CHARGE'
      ) AS linked
    `;
    if (cardFunding?.linked) await authorizeCards();
    await tx`
      WITH reversed AS (
        DELETE FROM transactions
        WHERE org_id = ${orgId} AND reference_id = ANY(${ids}::bigint[])
          AND reference_type IN ('PURCHASE', 'PURCHASE_SHIPPING')
        RETURNING account_id, amount
      ), totals AS (
        SELECT account_id, SUM(amount) AS amount FROM reversed GROUP BY account_id
      )
      UPDATE accounts a SET balance = a.balance + t.amount, updated_by = ${userId}
      FROM totals t WHERE a.id = t.account_id AND a.org_id = ${orgId}
    `;
    if (cardFunding?.linked) {
      await tx`
        WITH reversed AS (
          DELETE FROM credit_card_transactions
          WHERE org_id = ${orgId} AND purchase_batch_id = ANY(${ids}::bigint[]) AND type = 'CHARGE'
          RETURNING credit_card_id, currency, amount
        ), totals AS (
          SELECT credit_card_id,
            COALESCE(SUM(amount) FILTER (WHERE currency = 'USD'), 0) AS usd,
            COALESCE(SUM(amount) FILTER (WHERE currency IS DISTINCT FROM 'USD'), 0) AS local
          FROM reversed GROUP BY credit_card_id
        )
        UPDATE credit_cards c SET balance = c.balance - t.local, balance_usd = c.balance_usd - t.usd,
          updated_at = NOW(), updated_by = ${userId}
        FROM totals t WHERE c.id = t.credit_card_id AND c.org_id = ${orgId}
      `;
    }
    await tx`DELETE FROM purchase_batch_items WHERE org_id = ${orgId} AND purchase_batch_id = ANY(${ids}::bigint[])`;
    await tx`DELETE FROM purchase_batches WHERE org_id = ${orgId} AND id = ANY(${ids}::bigint[])`;
    return { ids, shipping_total: 0 };
  }

  if (locked.some((purchase) => Number(purchase.shipping) !== 0)) {
    throw new ImportGroupError("Confirmá por separado las compras que ya tienen un envío registrado.", 409);
  }
  const [itemCount] = await tx<{ count: number }>`
    SELECT COUNT(DISTINCT purchase_batch_id)::int AS count
    FROM purchase_batch_items
    WHERE org_id = ${orgId} AND purchase_batch_id = ANY(${ids}::bigint[]) AND quantity > 0
  `;
  if (itemCount?.count !== ids.length) throw new ImportGroupError("Una de las compras seleccionadas no tiene unidades para recibir.", 409);

  const { accountId, cardId, shippingTotal } = input;
  const receiptTime = new Date();
  const shippingDate = todayInTimeZone(timezone, receiptTime);
  const receivedAt = receiptTime.toISOString();
  const referenceId = input.rows.find((row) => row.shipping > 0)?.id;
  if (accountId) {
    const [account] = await tx`
      SELECT id FROM accounts WHERE id = ${accountId} AND org_id = ${orgId} AND is_active = TRUE FOR UPDATE
    `;
    if (!account) throw new ImportGroupError("Cuenta no encontrada", 404);
    await tx`
      INSERT INTO transactions (org_id, created_by, account_id, type, amount, description, category,
        reference_type, reference_id, effective_date, occurred_at)
      VALUES (${orgId}, ${userId}, ${accountId}, 'EXPENSE', ${shippingTotal}, 'Pago de envío del lote',
        ${INVENTORY_PURCHASE_CATEGORY}, 'PURCHASE_SHIPPING', ${referenceId}, ${shippingDate}, ${receivedAt})
    `;
    await tx`
      UPDATE accounts SET balance = balance - ${shippingTotal}, updated_by = ${userId}
      WHERE id = ${accountId} AND org_id = ${orgId}
    `;
  } else if (cardId) {
    await authorizeCards();
    const [card] = await tx<{ currency: string | null }>`
      SELECT o.currency FROM credit_cards cc JOIN organizations o ON o.id = cc.org_id
      WHERE cc.id = ${cardId} AND cc.org_id = ${orgId} AND cc.is_active = TRUE FOR UPDATE OF cc
    `;
    if (!card) throw new ImportGroupError("Tarjeta no encontrada", 404);
    const currency = (card.currency ?? "HNL").toUpperCase();
    await tx`
      INSERT INTO credit_card_transactions (org_id, created_by, credit_card_id, type, description, amount,
        currency, amount_local, purchase_batch_id, category, effective_date, occurred_at)
      VALUES (${orgId}, ${userId}, ${cardId}, 'CHARGE', 'Pago de envío', ${shippingTotal},
        ${currency}, ${shippingTotal}, ${referenceId}, ${INVENTORY_PURCHASE_CATEGORY}, ${shippingDate}, ${receivedAt})
    `;
    await tx`
      UPDATE credit_cards SET balance = balance + ${currency === "USD" ? 0 : shippingTotal},
        balance_usd = balance_usd + ${currency === "USD" ? shippingTotal : 0},
        updated_by = ${userId}, updated_at = NOW()
      WHERE id = ${cardId} AND org_id = ${orgId}
    `;
  }

  const shipping = input.rows.map((row) => row.shipping);
  if (shippingTotal > 0) {
    await tx`
      WITH allocations AS (
        SELECT s.id, s.shipping / SUM(pbi.quantity) AS per_unit
        FROM unnest(${ids}::bigint[], ${shipping}::numeric[]) AS s(id, shipping)
        JOIN purchase_batch_items pbi ON pbi.purchase_batch_id = s.id AND pbi.org_id = ${orgId}
        WHERE s.shipping > 0
        GROUP BY s.id, s.shipping
      )
      UPDATE purchase_batch_items pbi
      SET unit_cost = pbi.unit_cost + a.per_unit,
        total_cost = (pbi.unit_cost + a.per_unit) * pbi.quantity, updated_by = ${userId}
      FROM allocations a WHERE pbi.purchase_batch_id = a.id AND pbi.org_id = ${orgId}
    `;
  }
  await tx`
    INSERT INTO inventory_batches (org_id, created_by, product_id, variant_id, purchase_batch_item_id,
      qty_in, qty_available, unit_cost, received_date, received_at, warehouse_id)
    SELECT pb.org_id, ${userId}, pbi.product_id, pbi.variant_id, pbi.id, pbi.quantity, pbi.quantity,
      pbi.unit_cost, pb.purchase_date, COALESCE(pb.purchased_at, ${receivedAt}::timestamptz), pb.warehouse_id
    FROM purchase_batches pb
    JOIN purchase_batch_items pbi ON pbi.purchase_batch_id = pb.id AND pbi.org_id = pb.org_id
    WHERE pb.org_id = ${orgId} AND pb.id = ANY(${ids}::bigint[])
  `;
  await tx`
    INSERT INTO inventory_movements (org_id, created_by, movement_type, product_id, variant_id, quantity,
      reference_type, reference_id, notes, warehouse_id)
    SELECT pb.org_id, ${userId}, 'IN', pbi.product_id, pbi.variant_id, pbi.quantity,
      'PURCHASE', pb.id, pb.notes, pb.warehouse_id
    FROM purchase_batches pb
    JOIN purchase_batch_items pbi ON pbi.purchase_batch_id = pb.id AND pbi.org_id = pb.org_id
    WHERE pb.org_id = ${orgId} AND pb.id = ANY(${ids}::bigint[])
  `;
  await tx`
    UPDATE purchase_batches pb
    SET subtotal = pb.subtotal + s.shipping, total = pb.total + s.shipping, shipping = s.shipping,
      shipping_account_id = CASE WHEN s.shipping > 0 THEN ${accountId}::bigint ELSE pb.shipping_account_id END,
      status = 'COMPLETED', updated_by = ${userId}
    FROM unnest(${ids}::bigint[], ${shipping}::numeric[]) AS s(id, shipping)
    WHERE pb.id = s.id AND pb.org_id = ${orgId}
  `;
  return { ids, shipping_total: shippingTotal };
}
