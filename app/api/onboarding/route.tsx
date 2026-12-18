import { monitorRoute } from "@/lib/monitoring";
import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import {
  verifyAuth,
  createErrorResponse,
  isAuthSuccess,
  verifyResourceLimit,
} from "@/lib/auth";
import { FREE_PLAN_MAX_ACCOUNTS } from "@/lib/plan-limits";

const sql = neon(process.env.DATABASE_URL!);

// GET /api/onboarding — verificar si el usuario completó el onboarding
export const GET = monitorRoute("GET /api/onboarding", handleGET);
export const POST = monitorRoute("POST /api/onboarding", handlePOST);

async function handleGET(request: NextRequest) {
  const auth = await verifyAuth(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(
    auth.error,
    auth.status,
    "needsUpgrade" in auth ? auth.needsUpgrade : false,
  );

  try {
    const { userId } = auth.data;

    const [profile] = await sql`
      SELECT onboarding_completed, currency
      FROM user_profile
      WHERE user_id = ${userId}
    `;

    return Response.json({
      data: {
        onboarding_completed: profile?.onboarding_completed ?? false,
        currency: profile?.currency ?? "HNL",
        plan_slug: auth.data.subscription.planSlug ?? null,
      },
    });
  } catch (error) {
    console.error(" GET /api/onboarding:", error);
    return createErrorResponse("Error al verificar onboarding", 500);
  }
}

// POST /api/onboarding — completar onboarding
// Body: { currency: string, industry_id?: number, accounts: { name: string, type: string, balance?: number }[] }
async function handlePOST(request: NextRequest) {
  const auth = await verifyAuth(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(
    auth.error,
    auth.status,
    "needsUpgrade" in auth ? auth.needsUpgrade : false,
  );
  if (!auth.data.isOwner)
    return createErrorResponse("Solo el dueño puede completar el onboarding", 403);

  try {
    const { userId, orgId } = auth.data;
    const body = await request.json();

    const currency = (body?.currency ?? "HNL").toString().trim().toUpperCase();
    const industryId: number | null = body?.industry_id ? Number(body.industry_id) : null;
    const requestedAccounts = Array.isArray(body?.accounts) ? body.accounts : [];

    if (!currency || currency.length !== 3)
      return createErrorResponse("Moneda inválida", 400);

    if (industryId !== null && (!Number.isSafeInteger(industryId) || industryId <= 0))
      return createErrorResponse("Industria inválida", 400);

    // Límite temporal del plan Gratis (ver lib/plan-limits.ts) — espejo del
    // límite del cliente en app/(auth)/onboarding/page.tsx, para que no se
    // pueda saltar deshabilitando JS.
    if (requestedAccounts.length > FREE_PLAN_MAX_ACCOUNTS)
      return createErrorResponse(`El plan Gratis incluye hasta ${FREE_PLAN_MAX_ACCOUNTS} cuentas`, 400);

    const validTypes = ["CASH", "BANK", "WALLET", "OTHER"];
    const accounts: { name: string; type: string; balance: number }[] = [];
    for (const account of requestedAccounts) {
      const name = typeof account?.name === "string" ? account.name.trim() : "";
      const type = typeof account?.type === "string" ? account.type.toUpperCase() : "";
      const balance = Number(account?.balance ?? 0);
      if (!name)
        return createErrorResponse("El nombre de la cuenta es requerido", 400);
      if (!validTypes.includes(type))
        return createErrorResponse(`Tipo de cuenta inválido: ${account?.type}`, 400);
      if (!Number.isFinite(balance))
        return createErrorResponse("Saldo de cuenta inválido", 400);
      accounts.push({ name, type, balance });
    }
    if (!accounts.some((account) => account.type === "CASH"))
      return createErrorResponse("Debe incluir al menos una cuenta de efectivo", 400);

    const limit = await verifyResourceLimit(orgId, "accounts");
    if (!limit.withinLimit) {
      return createErrorResponse(
        limit.error ?? "Límite alcanzado",
        limit.status,
        "needsUpgrade" in limit ? !!limit.needsUpgrade : false,
      );
    }

    // Solo el intento que marca el perfil puede modificar la organización y sus cuentas.
    const [result] = await sql`
      WITH requested_industry AS (
        SELECT ${industryId}::bigint AS id
      ), valid_industry AS (
        SELECT requested.id
        FROM requested_industry requested
        LEFT JOIN industries i ON i.id = requested.id AND i.is_active = TRUE
        WHERE requested.id IS NULL OR i.id IS NOT NULL
      ), target_org AS (
        SELECT o.id, i.id AS industry_id
        FROM organizations o CROSS JOIN valid_industry i
        WHERE o.id = ${orgId} AND o.is_active = TRUE
        FOR NO KEY UPDATE OF o
      ), completed_profile AS (
        INSERT INTO user_profile (user_id, currency, onboarding_completed)
        SELECT ${userId}, ${currency}, TRUE FROM target_org
        ON CONFLICT (user_id) DO UPDATE
        SET currency = EXCLUDED.currency,
            onboarding_completed = TRUE,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_profile.onboarding_completed IS NOT TRUE
        RETURNING user_id, currency
      ), updated_org AS (
        UPDATE organizations o
        SET currency = profile.currency,
            industry_id = COALESCE(target.industry_id, o.industry_id),
            updated_at = CURRENT_TIMESTAMP
        FROM target_org target CROSS JOIN completed_profile profile
        WHERE o.id = target.id
        RETURNING o.id, profile.user_id
      ), created_accounts AS (
        INSERT INTO accounts (org_id, created_by, name, type, balance, is_active)
        SELECT o.id, o.user_id, entry.account->>'name', entry.account->>'type',
               (entry.account->>'balance')::numeric, TRUE
        FROM updated_org o
        CROSS JOIN jsonb_array_elements(${JSON.stringify(accounts)}::jsonb)
          WITH ORDINALITY AS entry(account, position)
        ORDER BY entry.position
        ON CONFLICT (org_id, name) DO NOTHING
      )
      SELECT EXISTS (SELECT 1 FROM valid_industry) AS industry_valid,
             EXISTS (SELECT 1 FROM target_org) AS org_exists,
             EXISTS (SELECT 1 FROM updated_org) AS completed
    `;

    if (!result.industry_valid) return createErrorResponse("Industria inválida", 400);
    if (!result.org_exists) return createErrorResponse("Organización no encontrada", 404);
    if (!result.completed) return createErrorResponse("El onboarding ya fue completado", 409);

    // Actualizar la cookie de sesión que cachea el proxy (mismo formato
    // que hikonta_nav en proxy.ts) para que la navegación al dashboard
    // no repita el fetch de sesión.
    const res = NextResponse.json(
      { message: "Onboarding completado", data: { currency, industry_id: industryId } },
      { status: 201 }
    );
    res.cookies.set(
      "hikonta_nav",
      `1|${auth.data.subscription.planSlug ?? ""}|${auth.data.firebaseUid}`,
      {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 600,
        secure: process.env.NODE_ENV === "production",
      }
    );
    return res;
  } catch (error) {
    console.error("POST /api/onboarding:", error instanceof Error ? error.name : "Error inesperado");
    return createErrorResponse("Error al completar onboarding", 500);
  }
}
