import type { TransactionSql } from "@/lib/db-transaction";
import { applyImportGroupAction, parseImportGroupAction } from "@/lib/purchase-import-group";

const user = { orgId: 7, userId: 9, timezone: "America/Tegucigalpa" };
const batchId = "2060c3a2-e45c-43d0-bc96-450ef44b06f2";

function database(options: { missing?: boolean; cardFunded?: boolean } = {}) {
  const queries: { text: string; values: unknown[] }[] = [];
  const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.join("?").replace(/\s+/g, " ").trim();
    queries.push({ text, values });
    if (text.startsWith("SELECT id, status")) {
      return (options.missing ? [101] : [101, 102]).map((id) => ({ id, status: "PENDING", shipping: 0 }));
    }
    if (text.startsWith("SELECT COUNT(DISTINCT")) return [{ count: 2 }];
    if (text.startsWith("SELECT id FROM accounts")) return [{ id: 8 }];
    if (text.startsWith("SELECT o.currency")) return [{ currency: "HNL" }];
    if (text.startsWith("SELECT EXISTS")) return [{ linked: options.cardFunded === true }];
    return [];
  }) as TransactionSql;
  return { sql, queries, by: (pattern: RegExp) => queries.filter(({ text }) => pattern.test(text)) };
}

const rows = [{ id: 101, shipping: 12.50 }, { id: 102, shipping: 7.26 }];

it("hace un solo débito y asigna a cada compra únicamente su parte del envío", async () => {
  const db = database();
  const input = parseImportGroupAction({ action: "confirm", rows, shipping_account_id: 8 });
  const result = await applyImportGroupAction(db.sql, user, batchId, input, async () => {});
  expect(db.by(/^SELECT id, status/)[0].values).toEqual([7, batchId, [101, 102]]);
  expect(db.by(/^INSERT INTO transactions/).map((query) => query.values.slice(0, 4))).toEqual([[7, 9, 8, 19.76]]);
  expect(db.by(/^UPDATE accounts/).map((query) => query.values)).toEqual([[19.76, 9, 8, 7]]);
  expect(db.by(/^WITH allocations/)[0].values.slice(0, 2)).toEqual([[101, 102], [12.50, 7.26]]);
  expect(db.by(/^WITH allocations/)[0].text).toContain("s.shipping / SUM(pbi.quantity)");
  expect(db.by(/^INSERT INTO inventory_batches/)[0].values.at(-1)).toEqual([101, 102]);
  expect(db.by(/^INSERT INTO inventory_movements/)[0].values.at(-1)).toEqual([101, 102]);
  expect(db.by(/status = 'COMPLETED'/)).toHaveLength(1);
  expect(result).toEqual({ ids: [101, 102], shipping_total: 19.76 });
});

it("usa una sola transacción de tarjeta cuando es el medio de pago elegido", async () => {
  const db = database();
  const input = parseImportGroupAction({ action: "confirm", rows, shipping_credit_card_id: 17 });
  let authorized = false;
  await applyImportGroupAction(db.sql, user, batchId, input, async () => { authorized = true; });
  expect(authorized).toBe(true);
  expect(db.by(/^INSERT INTO credit_card_transactions/).map((query) => query.values.slice(0, 7)))
    .toEqual([[7, 9, 17, 19.76, "HNL", 19.76, 101]]);
  expect(db.by(/^INSERT INTO transactions/)).toHaveLength(0);
});

it("rechaza toda la operación si una compra no está pendiente en ese lote", async () => {
  const db = database({ missing: true });
  const input = parseImportGroupAction({ action: "delete", rows });
  await expect(applyImportGroupAction(db.sql, user, batchId, input, async () => {})).rejects.toMatchObject({ status: 409 });
  expect(db.queries).toHaveLength(1);
});

it("elimina solo la selección y revierte cargos de cuenta y tarjeta", async () => {
  const db = database({ cardFunded: true });
  const input = parseImportGroupAction({ action: "delete", rows });
  let authorized = false;
  await applyImportGroupAction(db.sql, user, batchId, input, async () => { authorized = true; });
  expect(authorized).toBe(true);
  expect(db.by(/^WITH reversed/).map((query) => query.values.slice(0, 2))).toEqual([[7, [101, 102]], [7, [101, 102]]]);
  expect(db.by(/^DELETE FROM purchase_batches/)[0].values).toEqual([7, [101, 102]]);
  expect(db.by(/^INSERT INTO inventory_batches/)).toHaveLength(0);
});

it("rechaza compras repetidas y envíos con dos medios de pago", () => {
  expect(() => parseImportGroupAction({ action: "delete", rows: [rows[0], rows[0]] })).toThrow("repetida");
  expect(() => parseImportGroupAction({
    action: "confirm", rows, shipping_account_id: 8, shipping_credit_card_id: 17,
  })).toThrow("Elegí una cuenta o tarjeta");
});
