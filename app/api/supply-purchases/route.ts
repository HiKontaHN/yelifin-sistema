import { monitorRoute } from "@/lib/monitoring";
// app/api/supply-purchases/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuthAndSubscription, createErrorResponse, isAuthSuccess, requireFeature, requireModule } from "@/lib/auth";
import { addCalendarDays, isCalendarDate, resolveBusinessDateInput, todayInTimeZone } from "@/lib/date-utils";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/supply-purchases", handleGET);
export const POST = monitorRoute("POST /api/supply-purchases", handlePOST);

async function handleGET(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "inventory.purchases");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'INVENTORY', 'canView', 'SUPPLIES');
  if (deny) return deny;
  if (!auth.data.subscription.canUseSupplies) {
    return createErrorResponse("Tu plan no incluye Suministros", 403, true);
  }

  try {
    const { orgId } = auth.data;
    const { searchParams } = new URL(request.url);
    const from = searchParams.get("from");
    const to   = searchParams.get("to");

    if ((from && !isCalendarDate(from)) || (to && !isCalendarDate(to))) {
      return createErrorResponse("Rango de fechas inválido", 400);
    }
    const toExclusive = to ? addCalendarDays(to, 1) : null;

    const purchases = await sql`
      SELECT
        sp.id,
        sp.org_id,
        sp.supplier_id,
        sp.account_id,
        a.name AS account_name,
        sp.purchase_date::text AS purchase_date,
        sp.purchased_at,
        sp.created_at,
        COALESCE(SUM(spi.line_total), 0) AS total,
        COUNT(spi.id)::int AS items_count
      FROM supply_purchases sp
      LEFT JOIN supply_purchase_items spi ON spi.supply_purchase_id = sp.id
      LEFT JOIN accounts a ON a.id = sp.account_id
      WHERE sp.org_id = ${orgId}
        AND (${from}::date IS NULL OR sp.purchase_date >= ${from}::date)
        AND (${toExclusive}::date IS NULL OR sp.purchase_date < ${toExclusive}::date)
      GROUP BY sp.id, a.name
      ORDER BY sp.purchase_date DESC, sp.id DESC
    `;

    return Response.json({ data: purchases, total: purchases.length });
  } catch (error) {
    console.error(" GET /api/supply-purchases:", error);
    return createErrorResponse("Error al obtener compras de suministros", 500);
  }
}

async function handlePOST(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "inventory.purchases");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'INVENTORY', 'canEdit', 'SUPPLIES');
  if (deny) return deny;
  if (!auth.data.subscription.canUseSupplies) {
    return createErrorResponse("Tu plan no incluye Suministros", 403, true);
  }

  try {
    const { userId, orgId } = auth.data;
    const body = await request.json().catch(() => ({}));

    // Cuenta requerida
    const account_id = Number(body?.account_id);
    if (!account_id || isNaN(account_id))
      return createErrorResponse("La cuenta es requerida", 400);

    // Verificar cuenta
    const [account] = await sql`
      SELECT id, balance FROM accounts
      WHERE id = ${account_id} AND org_id = ${orgId} AND is_active = TRUE
    `;
    if (!account) return createErrorResponse("Cuenta no encontrada", 404);

    const supplier_id =
      body?.supplier_id === null || body?.supplier_id === undefined
        ? null
        : Number(body.supplier_id);

    if (supplier_id !== null && Number.isNaN(supplier_id))
      return createErrorResponse("Proveedor inválido", 400);

    const items = Array.isArray(body?.items) ? body.items : [];
    if (items.length === 0) return createErrorResponse("Se requiere al menos un item", 400);

    const rawPurchasedAt = typeof body?.purchased_at === "string" ? body.purchased_at.trim() || undefined : body?.purchased_at;
    const purchaseTime = resolveBusinessDateInput(body?.purchase_date, rawPurchasedAt, auth.data.timezone);
    if (!purchaseTime) return createErrorResponse("Fecha inválida", 400);
    const now = new Date();
    const purchaseDate = purchaseTime.date ?? todayInTimeZone(auth.data.timezone, now);
    const purchased_at = purchaseTime.timestamp ?? now.toISOString();

    const normalizedItems: { supply_id: number; quantity: number; unit_cost: number; line_total: number }[] = [];
    for (const it of items) {
      const supply_id  = Number(it?.supply_id);
      const quantity   = Number(it?.quantity);
      const unit_cost  = Number(it?.unit_cost);

      if (!supply_id  || isNaN(supply_id))  return createErrorResponse("supply_id inválido", 400);
      if (isNaN(quantity)  || quantity <= 0) return createErrorResponse("Cantidad inválida", 400);
      if (isNaN(unit_cost) || unit_cost < 0) return createErrorResponse("Costo unitario inválido", 400);

      normalizedItems.push({ supply_id, quantity, unit_cost, line_total: quantity * unit_cost });
    }

    const total = normalizedItems.reduce((acc, x) => acc + x.line_total, 0);

    await sql`BEGIN`;
    try {
      // 1. Crear supply_purchase con account_id
      const [purchase] = await sql`
        INSERT INTO supply_purchases (org_id, created_by, supplier_id, account_id, purchase_date, purchased_at)
        VALUES (${orgId}, ${userId}, ${supplier_id}, ${account_id}, ${purchaseDate}, ${purchased_at})
        RETURNING id
      `;
      const purchaseId = purchase.id as number;

      // 2. Items + actualizar stock
      for (const it of normalizedItems) {
        const [exists] = await sql`
          SELECT id FROM supplies
          WHERE id = ${it.supply_id} AND org_id = ${orgId} AND is_active = TRUE
        `;
        if (!exists) {
          await sql`ROLLBACK`;
          return createErrorResponse("Suministro no encontrado", 404);
        }

        await sql`
          INSERT INTO supply_purchase_items (
            org_id, created_by, supply_purchase_id, supply_id,
            quantity, unit_cost, line_total
          ) VALUES (
            ${orgId}, ${userId}, ${purchaseId}, ${it.supply_id},
            ${it.quantity}, ${it.unit_cost}, ${it.line_total}
          )
        `;

        await sql`
          UPDATE supplies
          SET stock = stock + ${it.quantity}, unit_cost = ${it.unit_cost}, updated_by = ${userId}
          WHERE id = ${it.supply_id} AND org_id = ${orgId}
        `;
      }

      // 3. Registrar transacción de egreso
      await sql`
        INSERT INTO transactions (
          org_id, created_by, account_id, type, amount,
          description, reference_type, reference_id, effective_date, occurred_at
        ) VALUES (
          ${orgId}, ${userId}, ${account_id}, 'EXPENSE', ${total},
          ${'Compra de suministros #' + purchaseId}, 'SUPPLY_PURCHASE', ${purchaseId},
          ${purchaseDate}, ${purchased_at}
        )
      `;

      // 4. Descontar balance de la cuenta
      await sql`
        UPDATE accounts
        SET balance = balance - ${total}, updated_by = ${userId}
        WHERE id = ${account_id} AND org_id = ${orgId}
      `;

      await sql`COMMIT`;

      return Response.json(
        { message: "Compra registrada", data: { id: purchaseId, total } },
        { status: 201 }
      );
    } catch (inner) {
      await sql`ROLLBACK`;
      throw inner;
    }
  } catch (error) {
    console.error(" POST /api/supply-purchases:", error);
    return createErrorResponse("Error al registrar compra de suministros", 500);
  }
}
