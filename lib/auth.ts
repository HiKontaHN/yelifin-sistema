// lib/auth.ts
import { NextRequest } from "next/server";
import { adminAuth } from "@/lib/firebase-admin";
import { neon } from "@neondatabase/serverless";
import { MODULES, MODULE_SUBITEMS, defaultSubitem } from "@/lib/permissions";
import { hasValidRequestOrigin } from "@/lib/request-origin";
import { withTransaction, type TransactionSql } from "@/lib/db-transaction";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, isValidTimeZone } from "@/lib/date-utils";

const sql = neon(process.env.DATABASE_URL!);

// ── Tipos ─────────────────────────────────────────────────────────────

export type OrgModule =
  | "DASHBOARD"
  | "PRODUCTS"
  | "INVENTORY"
  | "SALES"
  | "CUSTOMERS"
  | "FINANCES"
  | "EVENTS"
  | "REPORTS"
  | "ADMIN";

export type ModulePermissions = {
  canView: boolean;
  canEdit: boolean;
  canDelete: boolean;
  showCosts: boolean;
  showProfit: boolean;
};

export type AuthUser = {
  userId: number;
  orgId: number;
  roleId: number;
  roleName: string;
  isOwner: boolean; // true = bypass de permisos, acceso total
  firebaseUid: string;
  email: string;
  displayName: string;
  timezone: string;
  locale: string;
  emailVerified: boolean;
  isActive: boolean;
  subscription: {
    status: "TRIAL" | "ACTIVE" | "PAST_DUE" | "CANCELLED" | "EXPIRED";
    planSlug: string;
    contractedPlanSlug: string;
    graceEndsAt: string | null;
    isInGrace: boolean;
    isDegraded: boolean;
    isTrialExpired: boolean;
    canUseSupplies: boolean;
  };
};

type AuthResult =
  | { error: string; status: number; data: null; needsUpgrade?: boolean }
  | { error: null; status: 200; data: AuthUser; needsUpgrade?: never };

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(["TRIAL", "ACTIVE", "PAST_DUE"]);
const INACTIVE_SUBSCRIPTION = {
  error: "Tu suscripción no está activa",
  status: 403,
  data: null,
  needsUpgrade: true,
} as const;

type MobileAuthOptions = {
  allowMobileRead?: boolean;
  mobileWriteMethod?: "POST" | "PATCH" | "DELETE";
};

// ── verifyAuth ─────────────────────────────────────────────────────────

export async function verifyAuth(
  request: NextRequest,
  options: MobileAuthOptions & { allowUnverifiedEmail?: boolean } = {},
): Promise<AuthResult> {
  let decodedToken;
  const sessionCookie = request.cookies.get("hikonta_auth")?.value;
  try {
    const allowMobile = (options.allowMobileRead && request.method === "GET") ||
      request.method === options.mobileWriteMethod;
    const mobileToken = allowMobile
      ? /^Bearer ([^\s]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]
      : undefined;
    if (sessionCookie) {
      decodedToken = await adminAuth.verifySessionCookie(sessionCookie, true);
    } else if (mobileToken) {
      decodedToken = await adminAuth.verifyIdToken(mobileToken, true);
    } else {
      return { error: "No autorizado", status: 401, data: null };
    }
  } catch {
    return { error: "Token inválido o expirado", status: 401, data: null };
  }

  if (decodedToken.email_verified !== true && !options.allowUnverifiedEmail) {
    return { error: "Debes verificar tu correo para continuar", status: 403, data: null };
  }

  if (sessionCookie && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    if (!hasValidRequestOrigin(request)) {
      return { error: "Origen no autorizado", status: 403, data: null };
    }
  }

  try {
    const [row] = await sql`
      SELECT
        u.id                  AS user_id,
        u.firebase_uid,
        u.email,
        u.display_name,
        u.is_active,
        o.id                  AS org_id,
        o.owner_user_id,
        o.timezone,
        o.locale,
        r.id                  AS role_id,
        r.name                AS role_name,
        r.is_owner            AS role_is_owner,
        os.status             AS subscription_status,
        effective.slug        AS plan_slug,
        EXISTS (
          SELECT 1
          FROM plan_features pf
          JOIN system_features sf ON sf.id = pf.feature_id
          WHERE pf.plan_id = effective.id AND pf.is_enabled
            AND sf.feature_key = 'inventory.supplies' AND sf.is_active
        ) AS can_use_supplies,
        contracted.slug       AS contracted_plan_slug,
        os.grace_ends_at,
        os.is_in_grace,
        os.is_degraded,
        os.is_trial_expired
      FROM users u
      JOIN organization_members om ON om.user_id   = u.id     AND om.is_active = TRUE
      JOIN organizations         o  ON o.id         = om.org_id AND o.is_active  = TRUE
      JOIN org_roles             r  ON r.id         = om.role_id
      JOIN org_effective_subscriptions os ON os.org_id = o.id
      JOIN subscription_plans effective ON effective.id = os.effective_plan_id
      JOIN subscription_plans contracted ON contracted.id = os.contracted_plan_id
      WHERE u.firebase_uid = ${decodedToken.uid}
        AND (${!sessionCookie} = FALSE OR NOT EXISTS (
          SELECT 1 FROM partners p WHERE p.user_id = u.id
        ))
      ORDER BY om.joined_at ASC
      LIMIT 1
    `;

    if (!row) {
      return { error: "Usuario no encontrado", status: 404, data: null };
    }

    if (!row.is_active) {
      return { error: "Esta cuenta ha sido deshabilitada", status: 403, data: null };
    }

    const isOwner =
      row.role_is_owner === true || row.owner_user_id === row.user_id;

    if (row.is_degraded === true && !isOwner) {
      return {
        error: "El pago de la suscripción está pendiente y el acceso temporal está limitado al dueño de la organización",
        status: 403,
        data: null,
        needsUpgrade: true,
      };
    }

    return {
      error: null,
      status: 200,
      data: {
        userId: row.user_id,
        orgId: row.org_id,
        roleId: row.role_id,
        roleName: row.role_name,
        isOwner,
        firebaseUid: row.firebase_uid,
        email: row.email,
        displayName: row.display_name,
        timezone: row.timezone ?? DEFAULT_TIMEZONE,
        locale: row.locale ?? DEFAULT_LOCALE,
        emailVerified: decodedToken.email_verified ?? false,
        isActive: row.is_active,
        subscription: {
          status: row.subscription_status,
          planSlug: row.plan_slug,
          contractedPlanSlug: row.contracted_plan_slug,
          graceEndsAt: row.grace_ends_at ?? null,
          isInGrace: row.is_in_grace === true,
          isDegraded: row.is_degraded === true,
          isTrialExpired: row.is_trial_expired === true,
          canUseSupplies: row.can_use_supplies === true,
        },
      },
    };
  } catch (error) {
    console.error("Error en verifyAuth:", error);
    const connectionError = error as {
      sourceError?: { cause?: { code?: string } };
      cause?: { code?: string };
    } | null;
    const connectionCode = connectionError?.sourceError?.cause?.code ?? connectionError?.cause?.code;
    if (connectionCode && ["UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN"].includes(connectionCode)) {
      return {
        error: "No se pudo conectar con la base de datos para verificar tu sesión. La solicitud no llegó a procesarse. Intentá nuevamente en unos momentos.",
        status: 503,
        data: null,
      };
    }
    return { error: "Error interno del servidor", status: 500, data: null };
  }
}

// ── verifySubscription ─────────────────────────────────────────────────

export async function verifySubscription(
  orgId: number
): Promise<
  | (AuthResult & { data: null })
  | {
      error: null;
      status: 200;
      isActive: true;
      planSlug: string;
      contractedPlanSlug: string;
      graceEndsAt: string | null;
      isInGrace: boolean;
      isDegraded: boolean;
      isTrialExpired: boolean;
    }
> {
  try {
    const [subscription] = await sql`
      SELECT
        os.status,
        effective.slug AS plan_slug,
        contracted.slug AS contracted_plan_slug,
        os.grace_ends_at,
        os.is_in_grace,
        os.is_degraded,
        os.is_trial_expired
      FROM org_effective_subscriptions os
      JOIN subscription_plans effective ON effective.id = os.effective_plan_id
      JOIN subscription_plans contracted ON contracted.id = os.contracted_plan_id
      WHERE os.org_id = ${orgId}
    `;

    if (!subscription) {
      return { error: "Suscripción no encontrada", status: 404, data: null };
    }

    if (!ACTIVE_SUBSCRIPTION_STATUSES.has(subscription.status)) {
      return { ...INACTIVE_SUBSCRIPTION };
    }

    return {
      error: null,
      status: 200,
      isActive: true,
      planSlug: subscription.plan_slug,
      contractedPlanSlug: subscription.contracted_plan_slug,
      graceEndsAt: subscription.grace_ends_at ?? null,
      isInGrace: subscription.is_in_grace === true,
      isDegraded: subscription.is_degraded === true,
      isTrialExpired: subscription.is_trial_expired === true,
    };
  } catch (error) {
    console.error("Error en verifySubscription:", error);
    return { error: "Error al verificar suscripción", status: 500, data: null };
  }
}

// ── verifyFeatureAccess ────────────────────────────────────────────────

export async function verifyFeatureAccess(orgId: number, featureKey: string) {
  try {
    const [row] = await sql`
      SELECT
        sp.slug,
        EXISTS (
          SELECT 1
          FROM plan_features   pf
          JOIN system_features sf ON sf.id = pf.feature_id
          WHERE pf.plan_id     = os.effective_plan_id
            AND sf.feature_key = ${featureKey}
            AND pf.is_enabled  = TRUE
            AND sf.is_active   = TRUE
        ) AS enabled
      FROM org_effective_subscriptions os
      JOIN subscription_plans sp ON sp.id = os.effective_plan_id
      WHERE os.org_id = ${orgId}
    `;

    if (!row?.enabled) {
      return {
        error: "Esta funcionalidad requiere un plan superior",
        status: 403,
        hasAccess: false,
        needsUpgrade: true,
      };
    }

    return { error: null, status: 200, hasAccess: true };
  } catch (error) {
    console.error("Error en verifyFeatureAccess:", error);
    return { error: "Error al verificar permisos", status: 500, hasAccess: false };
  }
}

// ── requireFeature ─────────────────────────────────────────────────────
// Devuelve Response 403 (con needs_upgrade) si el plan no tiene la feature,
// null si está OK. Uso: const deny = await requireFeature(orgId, 'reports.sales');
export async function requireFeature(
  orgId: number,
  featureKey: string
): Promise<Response | null> {
  const res = await verifyFeatureAccess(orgId, featureKey);
  if (!res.hasAccess) {
    return createErrorResponse(
      res.error ?? "Esta funcionalidad no está disponible en tu plan",
      res.status,
      "needsUpgrade" in res ? !!res.needsUpgrade : false
    );
  }
  return null;
}

// verifyAuth crea un objeto por petición. Las lecturas se comparten solo dentro de ese contexto.
const modulePermissionReads = new WeakMap<AuthUser, Map<string, Promise<ModulePermissions | null>>>();

async function queryModulePermissions(roleId: number, module: OrgModule, subitem: string): Promise<ModulePermissions | null> {
  const [perm] = await sql`
    SELECT can_view, can_edit, can_delete, show_costs, show_profit
    FROM org_role_permissions
    WHERE role_id = ${roleId} AND module = ${module} AND subitem = ${subitem}
  `;
  return perm ? {
    canView:    perm.can_view,
    canEdit:    perm.can_edit,
    canDelete:  perm.can_delete,
    showCosts:  perm.show_costs,
    showProfit: perm.show_profit,
  } : null;
}

async function readModulePermissions(auth: AuthUser, module: OrgModule, subitem: string) {
  let reads = modulePermissionReads.get(auth);
  if (!reads) {
    reads = new Map();
    modulePermissionReads.set(auth, reads);
  }

  const key = `${module}:${subitem}`;
  const pending = reads.get(key) ?? queryModulePermissions(auth.roleId, module, subitem);
  reads.set(key, pending);
  try {
    return await pending;
  } catch (error) {
    if (reads.get(key) === pending) reads.delete(key);
    throw error;
  }
}

// ── verifyModuleAccess ─────────────────────────────────────────────────
// Verifica que el rol del usuario tenga el permiso requerido en un módulo.
// El OWNER (isOwner=true) siempre tiene acceso total — no hace query a DB.

export async function verifyModuleAccess(
  auth: AuthUser,
  module: OrgModule,
  permission: keyof ModulePermissions,
  subitem: string = defaultSubitem(module)
): Promise<{ allowed: boolean; error?: string }> {
  if (auth.isOwner) return { allowed: true };

  try {
    const perm = await readModulePermissions(auth, module, subitem);
    if (!perm) return { allowed: false, error: "Sin acceso a este módulo" };
    return { allowed: perm[permission] };
  } catch (error) {
    console.error("Error en verifyModuleAccess:", error);
    return { allowed: false, error: "Error al verificar permisos" };
  }
}

// ── verifyAnyModuleAccess ───────────────────────────────────────────────
// Igual que verifyModuleAccess, pero concede acceso si CUALQUIERA de los
// módulos indicados otorga el permiso. Pensado para recursos compartidos
// entre módulos: ej. las cuentas se seleccionan al registrar una venta,
// una compra de inventario o un gasto de evento, aunque el rol no tenga
// acceso al módulo FINANZAS.

export async function verifyAnyModuleAccess(
  auth: AuthUser,
  modules: OrgModule[],
  permission: keyof ModulePermissions
): Promise<boolean> {
  if (auth.isOwner) return true;

  try {
    const rows = await sql`
      SELECT can_view, can_edit, can_delete, show_costs, show_profit
      FROM org_role_permissions
      WHERE role_id = ${auth.roleId} AND module = ANY(${modules})
    `;

    const column: Record<keyof ModulePermissions, string> = {
      canView: "can_view",
      canEdit: "can_edit",
      canDelete: "can_delete",
      showCosts: "show_costs",
      showProfit: "show_profit",
    };
    const col = column[permission];

    return rows.some((r) => r[col] === true);
  } catch (error) {
    console.error("Error en verifyAnyModuleAccess:", error);
    return false;
  }
}

// ── requireAnySubitem ────────────────────────────────────────────────────
// Para endpoints "resumen" que cruzan varios subitems de un mismo módulo
// (ej. finances/summary junta ACCOUNTS + TRANSACTIONS) — concede acceso
// si el rol tiene el permiso en CUALQUIERA de los subitems indicados.

export async function requireAnySubitem(
  auth: AuthUser,
  module: OrgModule,
  subitems: string[],
  permission: keyof ModulePermissions
): Promise<Response | null> {
  if (auth.isOwner) return null;

  try {
    const rows = await sql`
      SELECT can_view, can_edit, can_delete, show_costs, show_profit
      FROM org_role_permissions
      WHERE role_id = ${auth.roleId} AND module = ${module} AND subitem = ANY(${subitems})
    `;

    const column: Record<keyof ModulePermissions, string> = {
      canView: "can_view", canEdit: "can_edit", canDelete: "can_delete",
      showCosts: "show_costs", showProfit: "show_profit",
    };
    const col = column[permission];

    if (!rows.some((r) => r[col] === true)) {
      return createErrorResponse("Sin acceso a este módulo", 403);
    }
    return null;
  } catch (error) {
    console.error("Error en requireAnySubitem:", error);
    return createErrorResponse("Error al verificar permisos", 500);
  }
}

// ── getModulePermissions ───────────────────────────────────────────────
// Devuelve todos los permisos de un módulo para un usuario.
// Útil en endpoints que necesitan condicionar qué datos retornan
// (ej: ocultar columna de costos si show_costs=false).

export async function getModulePermissions(
  auth: AuthUser,
  module: OrgModule,
  subitem: string = defaultSubitem(module)
): Promise<ModulePermissions> {
  if (auth.isOwner) {
    return { canView: true, canEdit: true, canDelete: true, showCosts: true, showProfit: true };
  }

  try {
    const permissions = await readModulePermissions(auth, module, subitem);
    if (permissions) return { ...permissions };
  } catch {
    // Si falla la lectura, se ocultan todos los datos protegidos por el módulo.
  }
  return { canView: false, canEdit: false, canDelete: false, showCosts: false, showProfit: false };
}

// ── verifyResourceLimit ────────────────────────────────────────────────

export async function verifyResourceLimit(
  orgId: number,
  resourceType: "products" | "sales" | "transactions" | "accounts" | "supplies" | "users" | "warehouses"
) {
  try {
    const limits: Record<string, { column: string; countQuery: () => Promise<number> }> = {
      users: {
        column: "max_users",
        countQuery: async () => {
          const [r] = await sql`
            SELECT COUNT(*) AS count FROM organization_members
            WHERE org_id = ${orgId} AND is_active = TRUE
          `;
          return Number(r.count);
        },
      },
      warehouses: {
        column: "max_warehouses",
        countQuery: async () => {
          const [r] = await sql`
            SELECT COUNT(*) AS count FROM warehouses
            WHERE org_id = ${orgId} AND is_active = TRUE
          `;
          return Number(r.count);
        },
      },
      products: {
        column: "max_products",
        countQuery: async () => {
          const [r] = await sql`
            SELECT COUNT(*) AS count FROM products
            WHERE org_id = ${orgId} AND is_active = TRUE
          `;
          return Number(r.count);
        },
      },
      sales: {
        column: "max_sales_per_month",
        countQuery: async () => {
          const [r] = await sql`
            SELECT COUNT(*) AS count
            FROM sales s
            JOIN organizations o ON o.id = s.org_id
            WHERE s.org_id = ${orgId}
              AND DATE_TRUNC('month', s.sale_date) = DATE_TRUNC('month', (NOW() AT TIME ZONE o.timezone)::date)
              AND deleted_at IS NULL
          `;
          return Number(r.count);
        },
      },
      transactions: {
        column: "max_transactions_per_month",
        countQuery: async () => {
          const [r] = await sql`
            SELECT COUNT(*) AS count
            FROM transactions t
            JOIN organizations o ON o.id = t.org_id
            WHERE t.org_id = ${orgId}
              AND DATE_TRUNC('month', t.effective_date) = DATE_TRUNC('month', (NOW() AT TIME ZONE o.timezone)::date)
              AND deleted_at IS NULL
          `;
          return Number(r.count);
        },
      },
      accounts: {
        column: "max_accounts",
        countQuery: async () => {
          const [r] = await sql`
            SELECT COUNT(*) AS count FROM accounts
            WHERE org_id = ${orgId} AND is_active = TRUE
          `;
          return Number(r.count);
        },
      },
      supplies: {
        column: "max_supplies",
        countQuery: async () => {
          const [r] = await sql`
            SELECT COUNT(*) AS count FROM supplies
            WHERE org_id = ${orgId} AND is_active = TRUE
          `;
          return Number(r.count);
        },
      },
    };

    const [plan] = await sql`
      SELECT sp.max_products, sp.max_sales_per_month, sp.max_transactions_per_month,
             sp.max_accounts, sp.max_supplies, sp.max_users, sp.max_warehouses
      FROM org_effective_subscriptions os
      JOIN subscription_plans sp ON sp.id = os.effective_plan_id
      WHERE os.org_id = ${orgId}
    `;

    if (!plan) {
      return { error: "Plan no encontrado", status: 404, withinLimit: false };
    }

    const limitValue = plan[limits[resourceType].column];

    if (limitValue === null) {
      return { error: null, status: 200, withinLimit: true };
    }

    const currentCount = await limits[resourceType].countQuery();

    if (currentCount >= limitValue) {
      const messages = {
        products: "Has alcanzado el límite de productos para tu plan",
        sales: "Has alcanzado el límite de ventas mensuales para tu plan",
        transactions: "Has alcanzado el límite de transacciones mensuales para tu plan",
        accounts: "Has alcanzado el límite de cuentas para tu plan",
        supplies: "Has alcanzado el límite de suministros para tu plan",
        users: "Has alcanzado el límite de usuarios de tu equipo para tu plan",
        warehouses: "Has alcanzado el límite de bodegas para tu plan",
      };

      return {
        error: messages[resourceType],
        status: 403,
        withinLimit: false,
        needsUpgrade: true,
      };
    }

    return { error: null, status: 200, withinLimit: true };
  } catch (error) {
    console.error("Error en verifyResourceLimit:", error);
    return { error: "Error al verificar límites", status: 500, withinLimit: false };
  }
}

// ── getOrgTimezone ─────────────────────────────────────────────────────
// Helper para routes que necesitan el timezone de la org (reemplaza la
// consulta a user_profile que usaban antes de la migración multi-org).

export async function getOrgTimezone(orgId: number): Promise<string> {
  try {
    const [org] = await sql`
      SELECT timezone FROM organizations WHERE id = ${orgId}
    `;
    return org?.timezone ?? DEFAULT_TIMEZONE;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

// ── verifyAuthAndSubscription (helper combinado) ───────────────────────

export async function verifyAuthAndSubscription(
  request: NextRequest,
  options: MobileAuthOptions = {},
): Promise<AuthResult> {
  const authResult = await verifyAuth(request, options);
  if (authResult.error !== null) return authResult;

  if (!ACTIVE_SUBSCRIPTION_STATUSES.has(authResult.data.subscription.status)) {
    return { ...INACTIVE_SUBSCRIPTION };
  }
  return authResult;
}

// ── ensureOrgExists ────────────────────────────────────────────────────
// Crea org + rol OWNER + membership + suscripción para un usuario nuevo.
// Se usa en el flujo de onboarding y como fallback en login si no tiene org.

export async function ensureOrgExists(
  userId: number,
  orgName: string,
  timezone = DEFAULT_TIMEZONE,
  currency = "HNL",
  locale = DEFAULT_LOCALE,
  transaction?: TransactionSql,
): Promise<{ orgId: number; roleId: number; roleName: string }> {
  const safeTimezone = isValidTimeZone(timezone) ? timezone : DEFAULT_TIMEZONE;

  const provision = async (tx: TransactionSql) => {
    const [existing] = await tx`
      SELECT om.org_id, r.id AS role_id, r.name AS role_name
      FROM organization_members om
      JOIN organizations o ON o.id = om.org_id AND o.is_active = TRUE
      JOIN org_roles     r ON r.id = om.role_id
      WHERE om.user_id = ${userId} AND om.is_active = TRUE
      ORDER BY om.joined_at ASC
      LIMIT 1
    `;

    if (existing) {
      return { orgId: existing.org_id, roleId: existing.role_id, roleName: existing.role_name };
    }

    const slug = orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + userId;
    const [org] = await tx`
      INSERT INTO organizations (name, slug, timezone, currency, locale, owner_user_id)
      VALUES (${orgName}, ${slug}, ${safeTimezone}, ${currency}, ${locale}, ${userId})
      ON CONFLICT (slug) DO NOTHING
      RETURNING id
    `;
    const [ownedOrg] = org
      ? [org]
      : await tx`SELECT id FROM organizations WHERE owner_user_id = ${userId} AND is_active = TRUE LIMIT 1`;

    if (!ownedOrg) throw new Error("No se pudo crear la organización");

    await tx`
      INSERT INTO warehouses (org_id, name, is_active, is_default)
      SELECT ${ownedOrg.id}, 'Local Principal', TRUE, TRUE
      WHERE NOT EXISTS (
        SELECT 1 FROM warehouses WHERE org_id = ${ownedOrg.id}
      )
    `;

    const [ownerRole] = await tx`
      INSERT INTO org_roles (org_id, name, is_owner)
      VALUES (${ownedOrg.id}, 'Dueño', TRUE)
      ON CONFLICT (org_id, name) DO UPDATE SET is_owner = TRUE
      RETURNING id, name
    `;

    for (const module of MODULES) {
      for (const { code: subitem } of MODULE_SUBITEMS[module]) {
        await tx`
          INSERT INTO org_role_permissions (role_id, module, subitem, can_view, can_edit, can_delete, show_costs, show_profit)
          VALUES (${ownerRole.id}, ${module}, ${subitem}, TRUE, TRUE, TRUE, TRUE, TRUE)
          ON CONFLICT (role_id, module, subitem) DO NOTHING
        `;
      }
    }

    await tx`
      INSERT INTO organization_members (org_id, user_id, role_id, joined_at)
      VALUES (${ownedOrg.id}, ${userId}, ${ownerRole.id}, NOW())
      ON CONFLICT (org_id, user_id) DO UPDATE SET is_active = TRUE, role_id = EXCLUDED.role_id
    `;

    const [plan] = await tx`
      SELECT id FROM subscription_plans WHERE slug = 'trial' LIMIT 1
    `;
    if (plan) {
      await tx`
        INSERT INTO org_subscriptions (org_id, plan_id, status, trial_start_date, trial_end_date)
        VALUES (${ownedOrg.id}, ${plan.id}, 'TRIAL', NOW(), (NOW() AT TIME ZONE 'UTC') + INTERVAL '30 days')
        ON CONFLICT (org_id) DO NOTHING
      `;
    }

    return { orgId: ownedOrg.id, roleId: ownerRole.id, roleName: ownerRole.name };
  };
  return transaction ? provision(transaction) : withTransaction(provision);
}

// ── requireModule ──────────────────────────────────────────────────────
// Devuelve Response 403 si el rol no tiene el permiso, null si está OK.
// Uso: const deny = await requireModule(auth.data, 'SALES', 'canEdit');
//      if (deny) return deny;
export async function requireModule(
  auth: AuthUser,
  module: OrgModule,
  permission: keyof ModulePermissions,
  subitem?: string
): Promise<Response | null> {
  if (auth.isOwner) return null;
  const { allowed, error } = await verifyModuleAccess(auth, module, permission, subitem);
  if (!allowed) return createErrorResponse(error ?? "Sin acceso a este módulo", 403);
  return null;
}

// ── nullifyKeysDeep ────────────────────────────────────────────────────
// Pone en null (recursivamente) las claves indicadas de un payload.
// Se usa para aplicar show_costs / show_profit del rol sin reescribir
// cada query: el cliente ya oculta las columnas, esto evita que los
// valores viajen en la respuesta.
export function nullifyKeysDeep<T>(value: T, keys: ReadonlySet<string>): T {
  if (Array.isArray(value)) {
    for (const item of value) nullifyKeysDeep(item, keys);
  } else if (value !== null && typeof value === "object") {
    for (const k of Object.keys(value)) {
      if (keys.has(k)) {
        (value as Record<string, unknown>)[k] = null;
      } else {
        nullifyKeysDeep((value as Record<string, unknown>)[k], keys);
      }
    }
  }
  return value;
}

// ── createErrorResponse ────────────────────────────────────────────────

export function createErrorResponse(
  error: string,
  status: number,
  needsUpgrade: boolean = false
) {
  return Response.json(
    { error, ...(needsUpgrade && { needs_upgrade: true }) },
    { status }
  );
}

// ── isAuthSuccess ──────────────────────────────────────────────────────

export function isAuthSuccess(
  result: Awaited<ReturnType<typeof verifyAuth>>
): result is { error: null; status: 200; data: AuthUser } {
  return result.error === null;
}
