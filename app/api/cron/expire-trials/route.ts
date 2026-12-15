import { neon } from "@neondatabase/serverless";
import type { NextRequest } from "next/server";
import { monitorRoute } from "@/lib/monitoring";

export const GET = monitorRoute("GET /api/cron/expire-trials", handleGET);

async function handleGET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const sql = neon(process.env.DATABASE_URL!);
    const [{ updated }] = await sql`SELECT expire_trial_subscriptions() AS updated`;
    return Response.json({ ok: true, updated });
  } catch (error) {
    console.error("GET /api/cron/expire-trials:", error);
    return Response.json({ error: "No se pudieron actualizar las pruebas vencidas" }, { status: 500 });
  }
}
