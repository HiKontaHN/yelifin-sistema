import { monitorRoute } from "@/lib/monitoring";
// app/api/auth/register/route.ts
import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/firebase-admin";
import { neon } from "@neondatabase/serverless";
import { seedDefaultCategories } from "@/lib/seed-default-categories";
import { sharedRateLimit, getClientIP } from "@/lib/rate-limit";
import { ensureOrgExists } from "@/lib/auth";
import { redeemPartnerInviteCode } from "@/lib/partner-invites";
import { withTransaction } from "@/lib/db-transaction";
import { hasValidRequestOrigin } from "@/lib/request-origin";
import { meetsPasswordPolicy } from "@/lib/password-policy";
import {
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  ageOnCalendarDate,
  isCalendarDate,
  isValidTimeZone,
  todayInTimeZone,
} from "@/lib/date-utils";

const sql = neon(process.env.DATABASE_URL!);
const googleAccountConflict = {
  code: "google_account_exists",
  error: "Este correo ya está registrado. Inicia sesión con tu cuenta de HiKonta.",
};

async function verifyGoogleRegistrationToken(token: unknown) {
  if (typeof token !== "string") return null;
  const identity = await adminAuth.verifyIdToken(token, true).catch(() => null);
  if (!identity || identity.firebase.sign_in_provider !== "google.com" ||
      !identity.email || identity.email_verified !== true ||
      Date.now() / 1000 - identity.auth_time > 5 * 60) {
    return null;
  }
  return { uid: identity.uid, email: identity.email.toLowerCase() };
}

async function checkGoogleRegistration(req: NextRequest) {
  if (!hasValidRequestOrigin(req)) {
    return NextResponse.json({ error: "Origen no autorizado" }, { status: 403 });
  }
  const { allowed, retryAfterSec } = await sharedRateLimit(
    `register-google-check:${getClientIP(req)}`, 10, 60 * 60 * 1000,
  );
  if (!allowed) {
    return NextResponse.json({ error: "Demasiados intentos. Intenta más tarde." }, {
      status: 429,
      headers: { "Retry-After": String(retryAfterSec) },
    });
  }
  const body = await req.json().catch(() => null);
  const identity = await verifyGoogleRegistrationToken(body?.google_id_token);
  if (!identity) {
    return NextResponse.json({ error: "Vuelve a seleccionar una cuenta de Google con correo verificado." }, { status: 401 });
  }
  try {
    const [existing] = await sql`
      SELECT id FROM users WHERE LOWER(email) = ${identity.email} OR firebase_uid = ${identity.uid}
    `;
    if (existing) return NextResponse.json(googleAccountConflict, { status: 409 });
    return new NextResponse(null, { status: 204 });
  } catch {
    return NextResponse.json({ error: "No se pudo verificar tu cuenta. Intenta de nuevo." }, { status: 500 });
  }
}

export const POST = monitorRoute("POST /api/auth/register", handlePOST);

async function handlePOST(req: NextRequest) {
  if (req.nextUrl.searchParams.get("check") === "google") {
    return checkGoogleRegistration(req);
  }
  // 3 registros por IP cada hora
  const { allowed, retryAfterSec } = await sharedRateLimit(
    `register:${getClientIP(req)}`,
    3,
    60 * 60 * 1000,
  );
  if (!allowed) {
    return NextResponse.json(
      { error: "Demasiados intentos de registro. Intenta más tarde." },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfterSec) },
      },
    );
  }

  let createdFirebaseUid: string | null = null;

  try {
    const {
      email: submittedEmail,
      password,
      google_id_token,
      display_name,
      business_name,
      date_of_birth,
      partner_code,
      timezone,
      locale,
    } = await req.json();

    // ── Validaciones básicas ──────────────────────────────────────
    // La app nativa presenta un token explícito y prescinde de las cookies de sesión.
    const nativeGoogleToken = !req.headers.has("origin") && !req.headers.has("cookie")
      ? /^Bearer ([^\s]+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]
      : undefined;
    const withGoogle = google_id_token !== undefined || nativeGoogleToken !== undefined;
    if ((!withGoogle && (!submittedEmail || !password)) || !display_name || !business_name || !date_of_birth) {
      return NextResponse.json(
        { error: "Todos los campos son requeridos" },
        { status: 400 }
      );
    }

    const organizationTimezone = isValidTimeZone(timezone) ? timezone : DEFAULT_TIMEZONE;

    // Comprueba la mayoría de edad antes de guardar la fecha de nacimiento.
    const today = todayInTimeZone(organizationTimezone);
    if (!isCalendarDate(date_of_birth) || date_of_birth > today) {
      return NextResponse.json(
        { error: "Fecha de nacimiento inválida" },
        { status: 400 },
      );
    }

    if (ageOnCalendarDate(date_of_birth, today) < 18) {
      const response = NextResponse.json(
        { error: "Debes tener al menos 18 años para crear una cuenta" },
        { status: 403 },
      );
      // Discourages changing the answer through ordinary back-navigation.
      response.cookies.set("hikonta_age_ineligible", "1", {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 24 * 60 * 60,
        path: "/",
      });
      return response;
    }

    if (req.cookies.get("hikonta_age_ineligible")?.value === "1") {
      return NextResponse.json(
        { error: "No se puede completar el registro con esta sesión" },
        { status: 403 },
      );
    }

    if (!withGoogle && (typeof password !== "string" || !meetsPasswordPolicy(password))) {
      return NextResponse.json(
        { error: "La contraseña no cumple los requisitos" },
        { status: 400 }
      );
    }

    let organizationLocale = DEFAULT_LOCALE;
    if (typeof locale === "string" && locale.length <= 35) {
      try {
        organizationLocale = new Intl.Locale(locale).toString();
      } catch {
        organizationLocale = DEFAULT_LOCALE;
      }
    }

    if (withGoogle) {
      if (!nativeGoogleToken && !hasValidRequestOrigin(req)) {
        return NextResponse.json({ error: "Origen no autorizado" }, { status: 403 });
      }

      const identity = await verifyGoogleRegistrationToken(nativeGoogleToken ?? google_id_token);
      if (!identity) {
        return NextResponse.json({ error: "Vuelve a seleccionar una cuenta de Google con correo verificado." }, { status: 401 });
      }

      const { email } = identity;
      const account = await withTransaction(async (tx) => {
        const [existing] = await tx`
          SELECT id FROM users WHERE LOWER(email) = ${email} OR firebase_uid = ${identity.uid}
        `;
        if (existing) return null;

        const [user] = await tx`
          INSERT INTO users (firebase_uid, email, display_name, date_of_birth)
          VALUES (${identity.uid}, ${email}, ${display_name}, ${date_of_birth}::date)
          ON CONFLICT DO NOTHING
          RETURNING id
        `;
        if (!user) return null;

        await tx`
          INSERT INTO user_profile (user_id, business_name)
          VALUES (${user.id}, ${business_name})
        `;
        const { orgId } = await ensureOrgExists(
          user.id, business_name, organizationTimezone, "HNL", organizationLocale, tx,
        );
        await seedDefaultCategories(orgId, user.id, tx);
        return { userId: user.id, orgId };
      });

      if (!account) {
        return NextResponse.json(googleAccountConflict, { status: 409 });
      }

      await redeemRegistrationInvite(partner_code, account.orgId);
      return registrationResponse(account.userId, account.orgId, email, display_name);
    }

    const email = submittedEmail;
    // ── 1. Usuario previo en PostgreSQL con este email ─────────────
    // Si existe y su firebase_uid sigue vivo en Firebase → 409.
    // Si existe pero su firebase_uid ya no existe en Firebase (registro
    // huérfano de un intento fallido), se re-vincula al nuevo uid en el
    // paso 3 en lugar de borrar datos. Solo vale para filas que NUNCA tuvieron
    // organización: una fila con negocio (o desactivada) es una baja, no un
    // huérfano, y re-vincularla entregaría ese negocio a quien conozca el correo.
    const [existingUser] = await sql`
      SELECT u.id, u.firebase_uid, u.is_active,
             (EXISTS (SELECT 1 FROM organization_members om WHERE om.user_id = u.id)
              OR EXISTS (SELECT 1 FROM organizations o WHERE o.owner_user_id = u.id)) AS had_org
      FROM users u WHERE u.email = ${email} LIMIT 1
    `;

    if (existingUser && (existingUser.had_org || existingUser.is_active === false)) {
      return NextResponse.json(
        { error: "Este correo ya está registrado" },
        { status: 409 }
      );
    }

    if (existingUser?.firebase_uid) {
      try {
        await adminAuth.getUser(existingUser.firebase_uid);
        return NextResponse.json(
          { error: "Este correo ya está registrado" },
          { status: 409 }
        );
      } catch (fbError: any) {
        if (fbError.code !== "auth/user-not-found") throw fbError;
      }
    }

    // ── 2. Crear usuario en Firebase ──────────────────────────────
    try {
      const firebaseUser = await adminAuth.createUser({
        email,
        password,
        displayName: display_name,
      });
      createdFirebaseUid = firebaseUser.uid;
    } catch (firebaseError: any) {
      if (firebaseError.code === "auth/email-already-exists") {
        return NextResponse.json(
          { error: "Este correo ya está registrado" },
          { status: 409 }
        );
      }
      throw firebaseError;
    }

    // ── 3. Crear o re-vincular el usuario en PostgreSQL ───────────
    let userId: number;

    if (existingUser) {
      await sql`
        UPDATE users
        SET firebase_uid = ${createdFirebaseUid},
            display_name = ${display_name},
            date_of_birth = ${date_of_birth}::date,
            is_active    = TRUE,
            updated_at   = NOW()
        WHERE id = ${existingUser.id}
      `;
      userId = existingUser.id;

      await sql`
        INSERT INTO user_profile (user_id, business_name)
        VALUES (${userId}, ${business_name})
        ON CONFLICT (user_id) DO UPDATE SET business_name = EXCLUDED.business_name
      `;
    } else {
      const [newUser] = await sql`
        INSERT INTO users (firebase_uid, email, display_name, date_of_birth)
        VALUES (${createdFirebaseUid}, ${email}, ${display_name}, ${date_of_birth}::date)
        RETURNING id
      `;
      userId = newUser.id;

      await sql`
        INSERT INTO user_profile (user_id, business_name)
        VALUES (${userId}, ${business_name})
      `;
    }

    // ── 4. Org + rol dueño + membresía + suscripción trial ────────
    const { orgId } = await ensureOrgExists(
      userId,
      business_name,
      organizationTimezone,
      "HNL",
      organizationLocale,
    );

    // ── 5. Categorías por defecto (las cuentas se crean en onboarding)
    await seedDefaultCategories(orgId, userId, sql);

    // ── 6. Código de invitación de partner (opcional, ?ref= en /register)
    // Best-effort: un código inválido/vencido NUNCA debe tumbar el registro,
    // solo se ignora — el negocio ya se creó igual.
    await redeemRegistrationInvite(partner_code, orgId);
    return registrationResponse(userId, orgId, email, display_name);
  } catch (error: any) {
    console.error("Error en registro:", error?.code ?? "sin código");

    // Rollback Firebase si se creó. La creación de la organización usa una
    // transacción y no deja datos parciales en PostgreSQL.
    if (createdFirebaseUid) {
      try {
        await adminAuth.deleteUser(createdFirebaseUid);
      } catch (rollbackError) {
        console.error("Error en rollback Firebase:", rollbackError);
      }
    }

    if (error.code === "23505" && error.constraint === "users_email_key") {
      return NextResponse.json(
        { error: "Este correo ya está registrado" },
        { status: 409 }
      );
    }

    if (error.code === "23505" && error.constraint === "organizations_slug_key") {
      return NextResponse.json(
        { error: "Ya existe una organización con ese nombre. Intenta con otro nombre." },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { error: "Error al crear la cuenta. Por favor intenta de nuevo." },
      { status: 500 }
    );
  }
}

async function redeemRegistrationInvite(code: string | undefined, orgId: number) {
  if (!code) return;
  try {
    await redeemPartnerInviteCode(sql, code, orgId);
  } catch (error) {
    console.error("No se pudo canjear el código de partner en registro:", error);
  }
}

function registrationResponse(userId: number, orgId: number, email: string, displayName: string) {
  return NextResponse.json({
    message: "Cuenta creada exitosamente",
    data: { user: { id: userId, email, display_name: displayName }, org: { id: orgId } },
  }, { status: 201 });
}
