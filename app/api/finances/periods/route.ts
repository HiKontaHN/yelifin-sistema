import { monitorRoute } from "@/lib/monitoring";
// app/api/finances/periods/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuth, createErrorResponse, isAuthSuccess, requireAnySubitem } from "@/lib/auth";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/finances/periods", handleGET);

async function handleGET(request: NextRequest) {
  const auth = await verifyAuth(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  // Períodos cruza cuentas y transacciones — basta con ver alguno de los dos.
  const deny = await requireAnySubitem(auth.data, 'FINANCES', ['ACCOUNTS', 'TRANSACTIONS'], 'canView');
  if (deny) return deny;

  try {
    const { orgId } = auth.data;
    const periods = await sql`
      SELECT DISTINCT
        EXTRACT(YEAR  FROM effective_date)::int AS year,
        EXTRACT(MONTH FROM effective_date)::int AS month
      FROM transactions
      WHERE org_id = ${orgId}
      ORDER BY year DESC, month DESC
    `;
    return Response.json({ data: periods });
  } catch (error) {
    console.error(" GET /api/finances/periods:", error);
    return createErrorResponse("Error al obtener períodos", 500);
  }
}
