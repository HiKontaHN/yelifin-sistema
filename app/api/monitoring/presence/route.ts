import type { NextRequest } from "next/server";
import { z } from "zod";
import { createErrorResponse, isAuthSuccess, verifyAuth } from "@/lib/auth";
import { savePresence } from "@/lib/monitoring";

const payloadSchema = z.object({ idleMs: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });
const ACTIVE_WINDOW_MS = 5 * 60_000;

export async function POST(request: NextRequest) {
  if (process.env.MONITORING_ENABLED === "false") return new Response(null, { status: 204 });

  const payload = payloadSchema.safeParse(await request.json().catch(() => null));
  if (!payload.success) return createErrorResponse("Pulso de presencia inválido", 400);
  // Las pestañas con una versión anterior todavía pueden enviar pulsos inactivos.
  if (payload.data.idleMs >= ACTIVE_WINDOW_MS) return new Response(null, { status: 204 });

  const auth = await verifyAuth(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);

  try {
    const { userId, orgId, displayName } = auth.data;
    await savePresence(userId, orgId, displayName || `Usuario ${userId}`, payload.data.idleMs);
    return new Response(null, { status: 204 });
  } catch {
    return createErrorResponse("No se pudo guardar la presencia", 503);
  }
}
