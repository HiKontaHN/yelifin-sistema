import { monitorRoute } from "@/lib/monitoring";
// app/api/organization/members/create-user/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuth, createErrorResponse, isAuthSuccess, requireFeature, verifyResourceLimit, requireModule } from "@/lib/auth";
import { adminAuth } from "@/lib/firebase-admin";
import { sendMail } from "@/lib/mailer";
import { teamInviteTemplate } from "@/lib/email-templates";

const sql = neon(process.env.DATABASE_URL!);

export const POST = monitorRoute("POST /api/organization/members/create-user", handlePOST);

async function handlePOST(request: NextRequest) {
  const auth = await verifyAuth(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);

  const denyTeam = await requireModule(auth.data, 'ADMIN', 'canEdit', 'TEAM');
  if (denyTeam) return denyTeam;

  const denyFeature = await requireFeature(auth.data.orgId, "admin.multi_user");
  if (denyFeature) return denyFeature;

  const limit = await verifyResourceLimit(auth.data.orgId, "users");
  if (!limit.withinLimit) {
    return createErrorResponse(limit.error ?? "Límite alcanzado", limit.status, "needsUpgrade" in limit ? !!limit.needsUpgrade : false);
  }

  try {
    const { orgId } = auth.data;
    const { email, password, display_name, role_id, default_warehouse_id } = await request.json();

    if (!email?.trim())    return createErrorResponse("El email es requerido", 400);
    if (!password?.trim()) return createErrorResponse("La contraseña es requerida", 400);
    if (password.length < 6) return createErrorResponse("La contraseña debe tener al menos 6 caracteres", 400);
    if (!role_id)          return createErrorResponse("El rol es requerido", 400);

    let defaultWarehouseId: number | null = null;
    if (default_warehouse_id) {
      const [w] = await sql`
        SELECT id FROM warehouses
        WHERE id = ${Number(default_warehouse_id)} AND org_id = ${orgId} AND is_active = TRUE
      `;
      if (!w) return createErrorResponse("Bodega no encontrada o inactiva", 400);
      defaultWarehouseId = Number(w.id);
    }

    // Verificar que el rol pertenece a esta org y no es el rol owner
    const [role] = await sql`
      SELECT id, is_owner FROM org_roles WHERE id = ${role_id} AND org_id = ${orgId}
    `;
    if (!role)          return createErrorResponse("Rol no válido para esta organización", 400);
    if (role.is_owner)  return createErrorResponse("No se puede asignar el rol de dueño a un miembro nuevo", 400);

    // Obtener nombre/timezone/currency/locale de la org — el nombre va en el
    // correo de bienvenida, el resto hereda el perfil del nuevo usuario
    const [org] = await sql`
      SELECT name, timezone, currency, locale FROM organizations WHERE id = ${orgId}
    `;

    // Verificar que el email no está ya en uso en esta org
    const [existingInOrg] = await sql`
      SELECT om.id FROM organization_members om
      JOIN users u ON u.id = om.user_id
      WHERE om.org_id = ${orgId} AND u.email = ${email.trim().toLowerCase()} AND om.is_active = TRUE
    `;
    if (existingInOrg) return createErrorResponse("Ya existe un miembro con ese email en esta organización", 409);

    // Crear usuario en Firebase
    let fbUser;
    try {
      fbUser = await adminAuth.createUser({
        email:         email.trim().toLowerCase(),
        password,
        displayName:   display_name?.trim() || undefined,
        // Igual que en el registro normal — debe confirmar su correo antes
        // de poder pasar de /verify-email (ver proxy.ts + hooks/use-auth.ts).
        emailVerified: false,
        disabled:      false,
      });
    } catch (fbErr: any) {
      const msg = fbErr.code === "auth/email-already-exists"
        ? "Ya existe un usuario con ese email"
        : fbErr.message ?? "Error al crear usuario";
      return createErrorResponse(msg, 409);
    }

    // Crear registros en PostgreSQL — si algo falla, rollback del usuario
    // de Firebase para no dejarlo huérfano (ej: email ya existente en users
    // por ser miembro de otra organización)
    let member;
    try {
      const [user] = await sql`
        INSERT INTO users (firebase_uid, email, display_name, is_active)
        VALUES (
          ${fbUser.uid},
          ${email.trim().toLowerCase()},
          ${display_name?.trim() || null},
          TRUE
        )
        RETURNING id
      `;

      // Perfil mínimo — hereda timezone/currency/locale de la org
      await sql`
        INSERT INTO user_profile (user_id, timezone, currency, locale, onboarding_completed)
        VALUES (
          ${user.id},
          ${org.timezone ?? "UTC"},
          ${org.currency ?? "HNL"},
          ${org.locale   ?? "es-HN"},
          TRUE
        )
      `;

      // Agregar como miembro de la org con el rol y bodega seleccionados
      [member] = await sql`
        INSERT INTO organization_members (org_id, user_id, role_id, default_warehouse_id, joined_at)
        VALUES (${orgId}, ${user.id}, ${role_id}, ${defaultWarehouseId}, NOW())
        RETURNING id
      `;
    } catch (pgError: any) {
      try { await adminAuth.deleteUser(fbUser.uid); } catch {}
      if (pgError?.code === "23505") {
        return createErrorResponse("Ya existe un usuario con ese email", 409);
      }
      throw pgError;
    }

    // Devolver el miembro completo
    const [result] = await sql`
      SELECT
        om.id, om.user_id, om.role_id, om.is_active, om.joined_at, om.default_warehouse_id,
        u.email, u.display_name,
        r.name AS role_name, r.is_owner AS is_owner_role,
        w.name AS default_warehouse_name
      FROM organization_members om
      JOIN users     u ON u.id = om.user_id
      JOIN org_roles r ON r.id = om.role_id
      LEFT JOIN warehouses w ON w.id = om.default_warehouse_id
      WHERE om.id = ${member.id}
    `;

    // Correo de bienvenida — también sirve de verificación de cuenta (ver
    // emailVerified: false arriba). Best-effort: si el envío falla, el
    // usuario ya quedó creado y funcional, solo no recibió el correo; se
    // informa en la respuesta para que el dueño pueda avisarle a mano.
    let emailSent = true;
    try {
      const actionLink = await adminAuth.generateEmailVerificationLink(result.email);
      const { subject, html, text } = teamInviteTemplate({
        orgName:  org.name,
        roleName: result.role_name,
        actionLink,
      });
      await sendMail({ to: result.email, subject, html, text });
    } catch (mailError) {
      console.error("POST /api/organization/members/create-user (email):", mailError);
      emailSent = false;
    }

    return Response.json({ data: { ...result, email_sent: emailSent } }, { status: 201 });
  } catch (error) {
    console.error("POST /api/organization/members/create-user:", error);
    return createErrorResponse("Error al crear usuario", 500);
  }
}
