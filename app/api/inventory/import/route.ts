import { monitorRoute } from "@/lib/monitoring";
// app/api/inventory/import/route.ts
// Import masivo por Excel: productos + inventario (listo / pendiente de llegar),
// con una compra por fila de inventario y un identificador común de importación.
// ?dry_run=true valida y devuelve preview sin escribir.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import {
  verifyAuth,
  createErrorResponse,
  isAuthSuccess,
  requireModule,
  requireFeature,
  verifyResourceLimit,
} from "@/lib/auth";
import {
  parseWorkbook,
  validateRows,
  resolveRows,
  summarizeRows,
  type ResolvedRow,
} from "@/lib/import-inventory";
import { INVENTORY_PURCHASE_CATEGORY } from "@/lib/seed-default-categories";
import { resolveWarehouseId } from "@/lib/warehouses";
import { withTransaction } from "@/lib/db-transaction";
import { todayInTimeZone } from "@/lib/date-utils";
import { IMPORT_PROGRESS_CONTENT_TYPE, type ImportProgressEvent, type ImportRowResult as RowResult } from "@/lib/import-progress";

import { CARDS_NOT_IN_PLAN } from "@/lib/plan-messages";

const sql = neon(process.env.DATABASE_URL!);

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const BATCH_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const POST = monitorRoute("POST /api/inventory/import", handlePOST);

async function handlePOST(request: NextRequest) {
  const auth = await verifyAuth(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const deny = await requireModule(auth.data, "INVENTORY", "canEdit");
  if (deny) return deny;
  const denyFeature = await requireFeature(auth.data.orgId, "products.bulk_import");
  if (denyFeature) return denyFeature;

  try {
    const { userId, orgId, timezone } = auth.data;
    const url = new URL(request.url);
    const dryRun = url.searchParams.get("dry_run") === "true";

    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) return createErrorResponse("No se recibió ningún archivo", 400);
    if (file.size > MAX_FILE_BYTES)
      return createErrorResponse("El archivo no puede superar 5 MB", 400);

    const wh = await resolveWarehouseId(sql, orgId, formData.get("warehouse_id") as string | null);
    if (wh.warehouseId === null) return createErrorResponse(wh.error, 400);
    const warehouseId: number = wh.warehouseId;

    const buffer = Buffer.from(await file.arrayBuffer());
    const today = todayInTimeZone(timezone);
    const { rows, error: parseError } = await parseWorkbook(buffer, today);
    if (parseError) return createErrorResponse(parseError, 400);

    validateRows(rows);
    if (rows.some((row) => row.estado === "pendiente")) {
      const incomingFeature = await requireFeature(orgId, "inventory.incoming");
      if (incomingFeature) return incomingFeature;
    }
    const creditCardsFeature = await requireFeature(orgId, "finances.credit_cards");
    if (creditCardsFeature && creditCardsFeature.status >= 500) return creditCardsFeature;
    const canUseCreditCards = creditCardsFeature === null;
    const requestsCreditCard = rows.some((row) => row.cuentaRef?.kind === "credit_card");
    if (requestsCreditCard && creditCardsFeature) return creditCardsFeature.status === 403 ? createErrorResponse(CARDS_NOT_IN_PLAN, 403, true) : creditCardsFeature;

    const resolved = await resolveRows(rows, orgId, sql, canUseCreditCards);

    // ── Dry run: preview del archivo completo, sin escribir ───────────
    if (dryRun) {
      const summary = summarizeRows(resolved);
      const limitError = await checkPlanLimits(orgId, summary, timezone);
      if (limitError) return limitError;

      return Response.json({
        data: {
          rows: resolved.map((r) => ({
            rowNumber: r.rowNumber,
            sku: r.sku,
            nombre: r.nombre,
            productName: r.productName,
            cantidad: r.cantidad,
            costoUnitario: r.costoUnitario,
            fecha: r.fecha,
            estado: r.estado,
            account: r.account,
            action: r.action,
            errors: r.errors,
            warnings: r.warnings,
          })),
          summary,
        },
      });
    }

    // ── Ejecución por lotes: el cliente pide un rango [offset, offset+limit)
    // de filas ya resueltas para mantener cada request muy por debajo del
    // timeout de la función serverless. Cada fila se escribe en su propia
    // transacción para que pueda fallar sin dejar producto, compra, stock o
    // saldo parcialmente actualizados.
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
    const limitParam = url.searchParams.get("limit");
    const limit = limitParam ? Number(limitParam) || resolved.length : resolved.length;
    const chunk = resolved.slice(offset, offset + limit);

    const requestedBatchId = url.searchParams.get("import_batch_id");
    if (requestedBatchId !== null && !BATCH_ID_PATTERN.test(requestedBatchId))
      return createErrorResponse("Identificador de importación inválido", 400);
    if (offset > 0 && !requestedBatchId)
      return createErrorResponse("Se requiere el identificador para continuar la importación", 400);
    const importBatchId = requestedBatchId ?? randomUUID();
    if (chunk.length === 0)
      return createErrorResponse("No hay filas para procesar en ese rango", 400);

    const chunkSummary = summarizeRows(chunk);
    const limitError = await checkPlanLimits(orgId, chunkSummary, timezone);
    if (limitError) return limitError;

    async function* processRows() {
      for (const row of chunk) {
        if (row.action === "error") {
          yield rowResult(row, "failed", row.errors.join("; "));
        } else if (row.action === "omitir") {
          yield rowResult(row, "ok");
        } else {
          try {
            const purchaseId = await executeRow(row, orgId, userId, importBatchId, warehouseId, timezone);
            yield { ...rowResult(row, "ok"), ...(purchaseId ? { purchaseId } : {}) };
          } catch (rowError) {
            console.error(`Import fila ${row.rowNumber}:`, rowError);
            yield rowResult(row, "failed", "Error al procesar la fila — reintentala");
          }
        }
      }
    }
    const nextOffset = offset + chunk.length < resolved.length ? offset + chunk.length : null;
    const continuation = { importBatchId, nextOffset, totalRows: resolved.length };
    const rowResults = processRows();
    if (url.searchParams.get("stream") === "true") {
      const encoder = new TextEncoder();
      let cancelled = false;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await rowResults.next();
          if (cancelled) return;
          const event: ImportProgressEvent = next.done
            ? { type: "complete", ...continuation }
            : { type: "row", result: next.value };
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
          if (next.done) controller.close();
        },
        async cancel() {
          cancelled = true;
          await rowResults.return();
        },
      });
      return new Response(stream, {
        status: 201,
        headers: {
          "Content-Type": `${IMPORT_PROGRESS_CONTENT_TYPE}; charset=utf-8`,
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }

    const results: RowResult[] = [];
    for await (const result of rowResults) results.push(result);
    const failed = results.filter((r) => r.status === "failed").length;
    return Response.json(
      {
        message:
          failed === 0
            ? "Importación completada"
            : `Importación completada con ${failed} fila(s) fallida(s)`,
        data: { ...continuation, results, summary: chunkSummary },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/inventory/import:", error);
    return createErrorResponse("Error al procesar la importación", 500);
  }
}

// Valida límites del plan (productos, transacciones) contra un resumen —
// se usa tanto para el preview completo como para cada lote de ejecución.
async function checkPlanLimits(
  orgId: number,
  summary: ReturnType<typeof summarizeRows>,
  timezone: string,
): Promise<Response | null> {
  if (summary.newProducts > 0) {
    const limit = await verifyResourceLimit(orgId, "products");
    if (!limit.withinLimit) {
      return createErrorResponse(
        limit.error ?? "Límite de productos alcanzado",
        limit.status,
        "needsUpgrade" in limit ? !!limit.needsUpgrade : false
      );
    }
    const [plan] = await sql`
      SELECT sp.max_products,
        (SELECT COUNT(*) FROM products p WHERE p.org_id = ${orgId} AND p.is_active = TRUE)::int AS current_count
      FROM org_effective_subscriptions os
      JOIN subscription_plans sp ON sp.id = os.effective_plan_id
      WHERE os.org_id = ${orgId}
    `;
    if (
      plan &&
      plan.max_products !== null &&
      Number(plan.current_count ?? 0) + summary.newProducts > Number(plan.max_products)
    ) {
      return createErrorResponse(
        `El archivo crea ${summary.newProducts} productos y tu plan solo permite ${Number(plan.max_products) - Number(plan.current_count)} más`,
        403,
        true
      );
    }
  }

  if (summary.purchasesWithPayment > 0) {
    const today = todayInTimeZone(timezone);
    const [year, month] = today.split("-").map(Number);
    const monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
    const nextMonthStart = month === 12
      ? `${year + 1}-01-01`
      : `${year}-${String(month + 1).padStart(2, "0")}-01`;
    const [plan] = await sql`
      SELECT sp.max_transactions_per_month,
        (SELECT COUNT(*) FROM transactions t
         WHERE t.org_id = ${orgId}
           AND t.effective_date >= ${monthStart}::date
           AND t.effective_date < ${nextMonthStart}::date)::int AS current_count
      FROM org_effective_subscriptions os
      JOIN subscription_plans sp ON sp.id = os.effective_plan_id
      WHERE os.org_id = ${orgId}
    `;
    if (
      plan &&
      plan.max_transactions_per_month !== null &&
      Number(plan.current_count ?? 0) + summary.purchasesWithPayment >
        Number(plan.max_transactions_per_month)
    ) {
      return createErrorResponse(
        "El archivo crearía más transacciones de las que permite tu plan este mes",
        403,
        true
      );
    }
  }

  return null;
}

function rowResult(row: ResolvedRow, status: "ok" | "failed", error?: string): RowResult {
  return {
    rowNumber: row.rowNumber,
    sku: row.sku,
    productName: row.productName ?? row.nombre,
    action: row.action,
    status,
    ...(error ? { error } : {}),
  };
}

// Ejecuta una fila según la matriz de acciones. Devuelve el id de la compra
// creada (si la fila generó una). Cada fila usa una transacción independiente:
// una fila fallida no revierte las anteriores ni deja sus propias escrituras a
// medias.
async function executeRow(
  row: ResolvedRow,
  orgId: number,
  userId: number,
  importBatchId: string,
  warehouseId: number,
  timezone: string,
): Promise<number | null> {
  return withTransaction(async (tx) => {
    let productId = row.productId;

    // 1. Crear el producto o reutilizar el que otra fila ya creó para este SKU.
    if (productId === null && row.newProduct) {
      const { sku, name, description, price } = row.newProduct;
      const finalSku =
        sku ??
        `PRD-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      const [product] = await tx`
        INSERT INTO products (org_id, created_by, name, description, sku, barcode, price, image_url, is_service)
        VALUES (
          ${orgId}, ${userId}, ${name}, ${description},
          ${finalSku}, ${null}, ${price}, ${null}, ${false}
        )
        ON CONFLICT (org_id, sku) DO NOTHING
        RETURNING id
      `;
      if (product) {
        productId = Number(product.id);
      } else if (sku) {
        const [existing] = await tx`
          SELECT p.id FROM products p
          WHERE p.org_id = ${orgId} AND p.sku = ${sku} AND p.is_active = TRUE
            AND (${row.cantidad === null} OR (
              NOT p.is_service AND NOT EXISTS (
                SELECT 1 FROM product_variants pv
                WHERE pv.product_id = p.id AND pv.org_id = p.org_id AND pv.is_active = TRUE
              )
            ))
        `;
        if (existing) productId = Number(existing.id);
      }
    }
    if (productId === null) throw new Error("No se pudo resolver el producto de la fila");

    // Fila sin cantidad: solo crear el producto
    if (row.cantidad === null) return null;

    const quantity = row.cantidad;
    const unitCost = row.costoUnitario ?? 0;
    const totalCost = unitCost * quantity;
    const businessDate = row.fecha ?? todayInTimeZone(timezone);
    const occurredAt = row.fecha ? `${businessDate}T12:00:00.000Z` : new Date().toISOString();
    const isPending = row.estado === "pendiente";
    const { account } = row;
    const label = row.productName ?? row.nombre ?? "producto";
    const txDescription = `Compra — ${label}${row.sku ? ` (${row.sku})` : ""}`;

    // 2. Cada fila de stock pertenece a la importación, incluso sin cuenta.
    const [batch] = await tx`
      INSERT INTO purchase_batches (
        org_id, created_by, account_id, shipping_account_id, currency, exchange_rate,
        subtotal, shipping, tax, total, is_paid, purchase_date, purchased_at, notes, status, import_batch_id, warehouse_id
      ) VALUES (
        ${orgId}, ${userId},
        ${account?.kind === "account" ? account.id : null}, ${null},
        ${"HNL"}, ${1},
        ${totalCost}, ${0}, ${0}, ${totalCost},
        ${false}, ${businessDate}, ${occurredAt}, ${"Importación Excel"}, ${isPending ? "PENDING" : "COMPLETED"}, ${importBatchId}, ${warehouseId}
      )
      RETURNING id
    `;
    const purchaseId = Number(batch.id);

    const [batchItem] = await tx`
      INSERT INTO purchase_batch_items (
        org_id, created_by, purchase_batch_id, product_id, variant_id,
        quantity, unit_cost_usd, unit_cost, total_cost
      ) VALUES (
        ${orgId}, ${userId}, ${purchaseId}, ${productId}, ${row.variantId},
        ${quantity}, ${unitCost}, ${unitCost}, ${totalCost}
      )
      RETURNING id
    `;

    // 3. Movimiento financiero (solo si la fila trae cuenta)
    if (account?.kind === "credit_card") {
      await tx`
        INSERT INTO credit_card_transactions (
          org_id, created_by, credit_card_id, type, description,
          amount, currency, exchange_rate, amount_local,
          purchase_batch_id, category, effective_date, occurred_at
        ) VALUES (
          ${orgId}, ${userId}, ${account.id}, 'CHARGE', ${txDescription},
          ${totalCost}, ${"HNL"}, ${null}, ${totalCost},
          ${purchaseId}, ${INVENTORY_PURCHASE_CATEGORY}, ${businessDate}, ${occurredAt}
        )
      `;
      await tx`
        UPDATE credit_cards SET balance = balance + ${totalCost}, updated_at = NOW(), updated_by = ${userId}
        WHERE id = ${account.id} AND org_id = ${orgId}
      `;
    } else if (account) {
      await tx`
        INSERT INTO transactions (
          org_id, created_by, account_id, type, amount,
          description, category, reference_type, reference_id, effective_date, occurred_at
        ) VALUES (
          ${orgId}, ${userId}, ${account.id}, 'EXPENSE', ${totalCost},
          ${txDescription}, ${INVENTORY_PURCHASE_CATEGORY}, 'PURCHASE', ${purchaseId}, ${businessDate}, ${occurredAt}
        )
      `;
      await tx`
        UPDATE accounts SET balance = balance - ${totalCost}, updated_by = ${userId}
        WHERE id = ${account.id} AND org_id = ${orgId}
      `;
    }

    // 4. Inventario inmediato solo si está listo (pendiente lo genera el PATCH al llegar)
    if (!isPending) {
      await tx`
        INSERT INTO inventory_batches (
          org_id, created_by, product_id, variant_id, purchase_batch_item_id,
          qty_in, qty_available, unit_cost, received_date, received_at, warehouse_id
        ) VALUES (
          ${orgId}, ${userId}, ${productId}, ${row.variantId}, ${batchItem.id},
          ${quantity}, ${quantity}, ${unitCost}, ${businessDate}, ${occurredAt}, ${warehouseId}
        )
      `;
      await tx`
        INSERT INTO inventory_movements (
          org_id, created_by, movement_type, product_id, variant_id,
          quantity, reference_type, reference_id, notes, warehouse_id
        ) VALUES (
          ${orgId}, ${userId}, 'IN', ${productId}, ${row.variantId},
          ${quantity}, 'PURCHASE', ${purchaseId}, ${"Importación Excel"}, ${warehouseId}
        )
      `;
    }
    return purchaseId;
  });
}
