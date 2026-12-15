import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/inventory/import/route";
import { GET as getPurchase, PATCH as confirmArrival } from "@/app/api/purchases/[id]/route";
import { IMPORT_PROGRESS_CONTENT_TYPE, readImportProgress } from "@/lib/import-progress";

const mockRead = jest.fn();
const mockWrite = jest.fn();
const mockRequireFeature = jest.fn<Promise<Response | null>, [number, string]>();

jest.mock("@neondatabase/serverless", () => ({ neon: () => (...args: unknown[]) => mockRead(...args) }));
jest.mock("@/lib/db-transaction", () => ({
  withTransaction: (callback: (sql: typeof mockWrite) => Promise<unknown>) => callback(mockWrite),
}));
jest.mock("@/lib/auth", () => {
  const verify = async () => ({ data: { orgId: 7, userId: 9, timezone: "America/Tegucigalpa" } });
  return {
    verifyAuth: verify,
    verifyAuthAndSubscription: verify,
    isAuthSuccess: () => true,
    getModulePermissions: async () => ({ showCosts: true }),
    requireModule: async () => null,
    requireFeature: (orgId: number, key: string) => mockRequireFeature(orgId, key),
    verifyResourceLimit: async () => ({ withinLimit: true }),
    createErrorResponse: (message: string, status: number) => Response.json({ message }, { status }),
  };
});

const sqlText = (parts: readonly string[]) => parts.join("?").replace(/\s+/g, " ").trim();
const matching = (mock: jest.Mock, pattern: RegExp) =>
  mock.mock.calls.filter(([parts]) => pattern.test(sqlText(parts))).map(([, ...values]) => values);

async function importFile(includePending = true) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Productos");
  sheet.addRow(["sku", "nombre", "precio", "cantidad", "costo_unitario", "estado", "cuenta"]);
  if (includePending) sheet.addRow(["taza", null, null, 2, 10, "listo"]);
  sheet.addRow(["TAZA", "Taza", 25, 3, 12, includePending ? "pendiente" : "listo", "Caja"]);
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  return (query: string) => {
    const form = new FormData();
    form.append("file", new File([bytes], "inventario.xlsx"));
    return POST(new NextRequest("http://localhost/api/inventory/import?" + query, { method: "POST", body: form }));
  };
}

beforeEach(() => {
  mockRequireFeature.mockReset().mockResolvedValue(null);
  let productExists = false;
  let id = 100;
  mockRead.mockReset().mockImplementation(async (parts: TemplateStringsArray) => {
    const query = sqlText(parts);
    if (query.includes("FROM warehouses")) return [{ id: 11 }];
    if (query.startsWith("SELECT p.id, p.sku") && productExists) return [{ id: 48, sku: "TAZA", name: "Taza" }];
    if (query.includes("FROM accounts WHERE")) return [{ id: 71, name: "Caja" }];
    if (query.startsWith("SELECT sp.max_products")) return [{ max_products: 1, current_count: 0 }];
    return [];
  });
  mockWrite.mockReset().mockImplementation(async (parts: TemplateStringsArray) => {
    const query = sqlText(parts);
    if (query.startsWith("INSERT INTO products")) {
      if (productExists) return [];
      productExists = true;
      return [{ id: 48 }];
    }
    if (query.startsWith("SELECT p.id FROM products")) return [{ id: 48 }];
    if (query.includes("FOR UPDATE")) return [{ status: "PENDING" }];
    return query.includes("RETURNING id") ? [{ id: ++id }] : [];
  });
});

it.each([true, false])("aplica En camino solo a archivos con compras pendientes (%s)", async (pending) => {
  mockRequireFeature.mockImplementation(async (_, key) =>
    key === "inventory.incoming" ? new Response(null, { status: 403 }) : null,
  );
  const send = await importFile(pending);
  const response = await send("dry_run=true");
  expect(response.status).toBe(pending ? 403 : 200);
  expect(mockWrite).not.toHaveBeenCalled();
});

it.each([false, true])("vincula ambas filas de un SKU con el mismo lote (por bloques: %s)", async (chunked) => {
  const send = await importFile();
  const preview = await send("dry_run=true");
  expect(preview.status).toBe(200);
  expect((await preview.json()).data.summary).toMatchObject({ newProducts: 1, readyBatches: 1, pendingPurchases: 1, errorRows: 0 });
  expect(mockWrite).not.toHaveBeenCalled();

  const first = await send(chunked ? "limit=1" : "");
  expect(first.status).toBe(201);
  const { data } = await first.json();
  const { importBatchId } = data;
  expect(importBatchId).toMatch(/^[a-f0-9-]{36}$/);
  if (chunked) {
    expect(data.nextOffset).toBe(1);
    expect((await send("offset=1")).status).toBe(400);
    const second = await send("offset=1&import_batch_id=" + importBatchId);
    expect(second.status).toBe(201);
    expect((await second.json()).data).toMatchObject({ importBatchId, results: [{ status: "ok", purchaseId: 103 }] });
  }
  const purchases = matching(mockWrite, /^INSERT INTO purchase_batches/);
  expect(purchases.map((values) => [values[2], ...values.slice(-3)])).toEqual([
    [null, "COMPLETED", importBatchId, 11], [71, "PENDING", importBatchId, 11],
  ]);
  expect(matching(mockWrite, /^INSERT INTO purchase_batch_items/).map((values) => values.slice(2, 4)))
    .toEqual([[101, 48], [103, 48]]);
  expect(matching(mockWrite, /^INSERT INTO inventory_batches/).map((values) => values.slice(2, 6)))
    .toEqual([[48, null, 102, 2]]);
  expect(matching(mockWrite, /^INSERT INTO inventory_movements.*'PURCHASE'/)[0].slice(2, 6))
    .toEqual([48, null, 2, 101]);
  expect(matching(mockWrite, /^INSERT INTO transactions/)).toEqual([expect.arrayContaining([71, 103])]);

  mockRead.mockResolvedValueOnce([{ id: 101, import_batch_id: importBatchId }])
    .mockResolvedValueOnce([{ id: 101 }, { id: 103 }])
    .mockResolvedValueOnce([{ batches_count: 2, status: null }])
    .mockResolvedValueOnce([{ id: 102 }, { id: 104 }]);
  const detail = await getPurchase(new NextRequest("http://localhost/api/purchases/101"), { params: Promise.resolve({ id: "101" }) });
  expect((await detail.json()).data).toMatchObject({ is_group: true, batches_count: 2 });
  expect(matching(mockRead, /WHERE org_id = \? AND import_batch_id/)).toEqual([[7, importBatchId]]);

  mockWrite.mockClear();
  mockRead.mockResolvedValueOnce([{ id: 103, status: "PENDING", shipping: 0, total: 36, warehouse_id: 11 }])
    .mockResolvedValueOnce([{ id: 104, product_id: 48, variant_id: null, quantity: 3, unit_cost: 12 }]);
  const confirmed = await confirmArrival(new NextRequest("http://localhost/api/purchases/103", {
    method: "PATCH", body: JSON.stringify({ action: "confirm" }),
  }), { params: Promise.resolve({ id: "103" }) });
  expect(confirmed.status).toBe(200);
  expect(matching(mockWrite, /^INSERT INTO inventory_batches/)[0].slice(2, 6)).toEqual([48, null, 104, 3]);
  expect(matching(mockWrite, /^INSERT INTO inventory_movements/)[0].slice(2, 6)).toEqual([48, null, 3, 103]);
  expect(matching(mockWrite, /^UPDATE purchase_batches/)).toEqual([[9, 103, 7]]);
  expect(matching(mockWrite, /^INSERT INTO transactions/)).toEqual([]);
});

it("envía la primera fila mientras la segunda del mismo bloque sigue pendiente", async () => {
  const write = mockWrite.getMockImplementation()!;
  let finishSecondRow!: () => void;
  const pendingWrite = new Promise<void>((resolve) => { finishSecondRow = resolve; });
  mockWrite.mockImplementation(async (parts: TemplateStringsArray, ...values: unknown[]) => {
    if (sqlText(parts).startsWith("INSERT INTO purchase_batches") && values.includes("PENDING")) {
      await pendingWrite;
    }
    return write(parts, ...values);
  });

  const send = await importFile();
  const response = await send("stream=true");
  expect(response.status).toBe(201);
  expect(response.headers.get("Content-Type")).toContain(IMPORT_PROGRESS_CONTENT_TYPE);
  const received: number[] = [];
  let firstRowReceived!: () => void;
  const firstRow = new Promise<void>((resolve) => { firstRowReceived = resolve; });
  const completion = readImportProgress(response.body, (result) => {
    received.push(result.rowNumber);
    firstRowReceived();
  });
  try {
    await Promise.race([firstRow, completion]);
    expect(received).toEqual([2]);
    expect(matching(mockWrite, /^INSERT INTO transactions/)).toEqual([]);
  } finally {
    finishSecondRow();
  }
  await expect(completion).resolves.toBeNull();
  expect(received).toEqual([2, 3]);
});
