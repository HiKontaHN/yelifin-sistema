import { monitorRoute } from "@/lib/monitoring";
// app/api/auth/me/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { adminAuth } from "@/lib/firebase-admin";
import { verifyAuth, createErrorResponse, isAuthSuccess } from "@/lib/auth";
import { MODULES, MODULE_SUBITEMS } from "@/lib/permissions";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, ageOnCalendarDate, isCalendarDate, isValidTimeZone, todayInTimeZone } from "@/lib/date-utils";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/auth/me", handleGET);
export const PATCH = monitorRoute("PATCH /api/auth/me", handlePATCH);

async function handleGET(request: NextRequest) {
  try {
    const sessionCookie = request.cookies.get("hikonta_auth")?.value;
    let firebaseUid: string;
    let sessionEmailVerified: boolean;
    if (sessionCookie) {
      try {
        const decoded = await adminAuth.verifySessionCookie(sessionCookie, true);
        firebaseUid = decoded.uid;
        sessionEmailVerified = decoded.email_verified === true;
      } catch {
        return createErrorResponse("Token inválido o expirado", 401);
      }
    } else {
      if (!request.headers.has("authorization")) return createErrorResponse("No autorizado", 401);
      const auth = await verifyAuth(request, { allowMobileRead: true });
      if (auth.error !== null) return createErrorResponse(auth.error, auth.status, auth.needsUpgrade);
      firebaseUid = auth.data.firebaseUid;
      sessionEmailVerified = auth.data.emailVerified;
    }

    // La cuenta de Firebase y el perfil consolidado se consultan en paralelo.
    // Esto conserva la detección de usuarios deshabilitados y evita el viaje
    // adicional a Neon que antes realizaba verifyAuth antes de esta consulta.
    const [firebaseUser, rows] = await Promise.all([
      adminAuth.getUser(firebaseUid).catch(() => null),
      sql`
      SELECT
        u.id,
        u.firebase_uid,
        u.email,
        u.display_name,
        to_char(u.date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
        u.photo_url,
        u.is_active,
        u.created_at,

        up.business_name,
        up.business_logo_url,
        up.onboarding_completed,

        o.id            AS org_id,
        o.name          AS org_name,
        o.slug          AS org_slug,
        o.logo_url      AS org_logo_url,
        o.timezone,
        o.currency,
        o.locale,
        o.industry_id,
        o.owner_user_id,

        r.id            AS role_id,
        r.name          AS role_name,
        r.is_owner      AS role_is_owner,

        os.id                   AS subscription_id,
        os.status               AS subscription_status,
        os.current_period_start,
        os.current_period_end,
        os.cancel_at_period_end,
        os.past_due_since,
        os.grace_ends_at,
        os.is_in_grace,
        os.is_degraded,
        os.is_trial_expired,

        sp.id               AS plan_id,
        sp.name             AS plan_name,
        sp.slug             AS plan_slug,
        sp.price_usd,
        sp.billing_interval,
        sp.max_products,
        sp.max_sales_per_month,
        sp.max_storage_mb,
        sp.max_supplies,

        contracted.id               AS contracted_plan_id,
        contracted.name             AS contracted_plan_name,
        contracted.slug             AS contracted_plan_slug,
        contracted.price_usd        AS contracted_price_usd,
        contracted.billing_interval AS contracted_billing_interval,

        COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'key', sf.feature_key,
              'name', sf.feature_name,
              'category', sf.category
            )
            ORDER BY sf.category, sf.feature_key
          )
          FROM plan_features pf
          JOIN system_features sf ON sf.id = pf.feature_id
          WHERE pf.plan_id = os.effective_plan_id
            AND os.status IN ('TRIAL', 'ACTIVE', 'PAST_DUE')
            AND pf.is_enabled = TRUE
            AND sf.is_active = TRUE
        ), '[]'::jsonb) AS plan_features,

        COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'module', orp.module,
              'subitem', orp.subitem,
              'can_view', orp.can_view,
              'can_edit', orp.can_edit,
              'can_delete', orp.can_delete,
              'show_costs', orp.show_costs,
              'show_profit', orp.show_profit
            )
            ORDER BY orp.module, orp.subitem
          )
          FROM org_role_permissions orp
          WHERE orp.role_id = r.id
        ), '[]'::jsonb) AS role_permissions

      FROM users u
      LEFT JOIN user_profile      up ON up.user_id  = u.id
      JOIN  organization_members  om ON om.user_id  = u.id  AND om.is_active = TRUE
      JOIN  organizations         o  ON o.id        = om.org_id AND o.is_active = TRUE
      JOIN  org_roles             r  ON r.id        = om.role_id
      JOIN  org_effective_subscriptions os ON os.org_id = o.id
      JOIN  subscription_plans    sp ON sp.id       = os.effective_plan_id
      JOIN  subscription_plans    contracted ON contracted.id = os.contracted_plan_id
      WHERE u.firebase_uid = ${firebaseUid}
      ORDER BY om.joined_at ASC
      LIMIT 1
      `,
    ]);

    if (!firebaseUser || firebaseUser.disabled) {
      return createErrorResponse("Cuenta deshabilitada o inexistente", 401);
    }

    const [row] = rows;

    if (!row) {
      return Response.json({ error: "Usuario no encontrado" }, { status: 404 });
    }

    if (!row.is_active) {
      return createErrorResponse("Esta cuenta ha sido deshabilitada", 403);
    }

    const featureRows = Array.isArray(row.plan_features) ? row.plan_features : [];
    const featuresByCategory = featureRows.reduce((acc: Record<string, any[]>, feature: any) => {
      if (!acc[feature.category]) acc[feature.category] = [];
      acc[feature.category].push(feature);
      return acc;
    }, {});

    // Permisos por módulo del rol actual
    const isOwner = row.role_is_owner === true || row.owner_user_id === row.id;

    if (row.is_degraded === true && !isOwner) {
      return createErrorResponse(
        "El pago de la suscripción está pendiente y el acceso temporal está limitado al dueño de la organización",
        403,
        true,
      );
    }

    // Permisos anidados por módulo y luego por subitem — ver
    // lib/permissions.ts (MODULE_SUBITEMS) para el catálogo completo.
    let permissionsMap: Record<string, Record<string, object>>;

    if (isOwner) {
      permissionsMap = Object.fromEntries(
        MODULES.map((m) => [m, Object.fromEntries(
          MODULE_SUBITEMS[m].map(({ code }) => [code, {
            can_view: true, can_edit: true, can_delete: true,
            show_costs: true, show_profit: true,
          }])
        )])
      );
    } else {
      permissionsMap = {};
      const permissionRows = Array.isArray(row.role_permissions) ? row.role_permissions : [];
      for (const p of permissionRows) {
        (permissionsMap[p.module] ??= {})[p.subitem] = {
          can_view: p.can_view, can_edit: p.can_edit, can_delete: p.can_delete,
          show_costs: p.show_costs, show_profit: p.show_profit,
        };
      }
    }

    return Response.json({
      session: {
        uid:                  firebaseUser.uid,
        email:                firebaseUser.email ?? null,
        displayName:          firebaseUser.displayName ?? null,
        emailVerified:        firebaseUser.emailVerified,
        sessionEmailVerified,
      },
      user: {
        id:           row.id,
        firebase_uid: row.firebase_uid,
        email:        row.email,
        display_name: row.display_name,
        date_of_birth: row.date_of_birth,
        photo_url:    row.photo_url,
        is_active:    row.is_active,
        created_at:   row.created_at,
      },
      profile: {
        user_id:              row.id,
        business_name:        row.business_name,
        business_logo_url:    row.business_logo_url,
        timezone:             row.timezone ?? DEFAULT_TIMEZONE,
        currency:             row.currency ?? "HNL",
        locale:               row.locale   ?? DEFAULT_LOCALE,
        onboarding_completed: row.onboarding_completed ?? false,
      },
      org: {
        id:          row.org_id,
        name:        row.org_name,
        slug:        row.org_slug,
        logo_url:    row.org_logo_url,
        timezone:    row.timezone ?? DEFAULT_TIMEZONE,
        currency:    row.currency ?? "HNL",
        locale:      row.locale   ?? DEFAULT_LOCALE,
        industry_id: row.industry_id ?? null,
      },
      role: {
        id:       row.role_id,
        name:     row.role_name,
        is_owner: isOwner,
      },
      permissions: permissionsMap,
      subscription: {
        id:                   row.subscription_id,
        status:               row.subscription_status,
        plan: {
          id:               row.plan_id,
          name:             row.plan_name,
          slug:             row.plan_slug,
          price_usd:        row.price_usd,
          billing_interval: row.billing_interval,
          limits: {
            max_products:        row.max_products,
            max_sales_per_month: row.max_sales_per_month,
            max_storage_mb:      row.max_storage_mb,
            max_supplies:         row.max_supplies,
          },
        },
        contracted_plan: {
          id:               row.contracted_plan_id,
          name:             row.contracted_plan_name,
          slug:             row.contracted_plan_slug,
          price_usd:        row.contracted_price_usd,
          billing_interval: row.contracted_billing_interval,
        },
        past_due_since:       row.past_due_since,
        grace_ends_at:        row.grace_ends_at,
        is_in_grace:          row.is_in_grace === true,
        is_degraded:          row.is_degraded === true,
        is_trial_expired:     row.is_trial_expired === true,
        current_period_start: row.current_period_start,
        current_period_end:   row.current_period_end,
        cancel_at_period_end: row.cancel_at_period_end,
      },
      features: featuresByCategory,
    });
  } catch (error: any) {
    console.error("Error en /api/auth/me:", error);
    return Response.json({ error: "Error al obtener información del usuario" }, { status: 500 });
  }
}

// ── PATCH /api/auth/me — actualizar perfil de usuario ─────────────────────────
async function handlePATCH(request: NextRequest) {
  const auth = await verifyAuth(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);

  try {
    const { userId, orgId, isOwner, timezone: accountTimezone } = auth.data;
    const body = await request.json() as Record<string, unknown>;
    const has = (k: string) => k in body;

    const dateOfBirth = body.date_of_birth;
    if (has("date_of_birth")) {
      const today = todayInTimeZone(accountTimezone);
      if (!isCalendarDate(dateOfBirth) || dateOfBirth > today) {
        return createErrorResponse("Fecha de nacimiento inválida", 400);
      }
      if (ageOnCalendarDate(dateOfBirth, today) < 18) {
        return createErrorResponse("Debes tener al menos 18 años para usar HiKonta", 400);
      }
    }

    if (has("timezone")) {
      if (!isValidTimeZone(body.timezone)) {
        return createErrorResponse("Zona horaria inválida", 400);
      }
      if (!isOwner) {
        return createErrorResponse("Solo el dueño puede cambiar la zona horaria", 403);
      }
      await sql`
        UPDATE organizations
        SET timezone = ${body.timezone}, updated_at = NOW()
        WHERE id = ${orgId}
      `;
    }

    if (has("display_name") || has("date_of_birth")) {
      const displayName = typeof body.display_name === "string" ? body.display_name.trim() || null : null;
      await sql`
        UPDATE users
        SET display_name = CASE WHEN ${has("display_name")} THEN ${displayName}::text ELSE display_name END,
            date_of_birth = COALESCE(${dateOfBirth ?? null}::date, date_of_birth),
            updated_at = NOW()
        WHERE id = ${userId}
      `;
    }

    const patchProfile =
      has("business_name") || has("business_logo_url") ||
      has("timezone")      || has("currency")           || has("locale");

    if (patchProfile) {
      const [current] = await sql`
        SELECT business_name, business_logo_url, timezone, currency, locale
        FROM user_profile WHERE user_id = ${userId}
      `;

      const business_name     = has("business_name")     ? (body.business_name     as string | null) : current?.business_name;
      const business_logo_url = has("business_logo_url") ? (body.business_logo_url as string | null) : current?.business_logo_url;
      const timezone          = has("timezone")          ? (body.timezone          as string)        : current?.timezone;
      const currency          = has("currency")          ? (body.currency          as string)        : current?.currency;
      const locale            = has("locale")            ? (body.locale            as string)        : current?.locale;

      await sql`
        UPDATE user_profile
        SET
          business_name     = ${business_name     ?? null},
          business_logo_url = ${business_logo_url ?? null},
          timezone          = ${timezone          ?? DEFAULT_TIMEZONE},
          currency          = ${currency          ?? "HNL"},
          locale            = ${locale            ?? DEFAULT_LOCALE},
          updated_at        = NOW()
        WHERE user_id = ${userId}
      `;
    }

    return Response.json({ message: "Perfil actualizado exitosamente" });
  } catch (error: any) {
    console.error("PATCH /api/auth/me:", error?.code ?? "sin código");
    return createErrorResponse("Error al actualizar el perfil", 500);
  }
}
