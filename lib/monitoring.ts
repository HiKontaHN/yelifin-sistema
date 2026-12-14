import { randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { after } from "next/server";

const bounds = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 60000, 3600000];
const instance = `next:${randomUUID()}`;
const minuteMs = 60_000;
const sql = () => neon(process.env.DATABASE_URL!);
const totals = () => ({ requests: 0, errors: 0, slow: 0, durationMs: 0, maxMs: 0, histogram: bounds.map(() => 0) });
type Totals = ReturnType<typeof totals>;
type Bucket = { totals: Totals; endpoints: Map<string, Totals> };
const pending = new Map<number, Bucket>();
let nextWriteAt = 0;
let nextCleanupAt = Date.now() + 10 * minuteMs;
let writing = false;

function observe(value: Totals, status: number, duration: number) {
  value.requests++;
  value.errors += Number(status >= 500);
  value.slow += Number(duration >= 1000);
  value.durationMs += duration;
  value.maxMs = Math.max(value.maxMs, duration);
  value.histogram[bounds.findIndex((bound) => duration <= bound)]++;
}

async function flush() {
  const now = Date.now();
  if (writing || now < nextWriteAt) return;
  writing = true;
  nextWriteAt = now + 15_000;
  const minuteNow = Math.floor(now / minuteMs) * minuteMs;
  try {
    const database = sql();
    for (const [minute, bucket] of pending) {
      const payload = JSON.stringify({
        totals: bucket.totals,
        endpoints: [...bucket.endpoints].map(([name, totals]) => ({ name, totals })),
      });
      await database`
        INSERT INTO system_monitoring_snapshots (instance_id, minute, payload)
        VALUES (${instance}, ${new Date(minute).toISOString()}::timestamptz, ${payload}::jsonb)
        ON CONFLICT (instance_id, minute)
        DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
      `;
      if (minute < minuteNow) pending.delete(minute);
    }
    if (now >= nextCleanupAt) {
      nextCleanupAt = now + 10 * minuteMs;
      await database`DELETE FROM system_monitoring_snapshots
        WHERE minute < NOW() - INTERVAL '25 hours' AND instance_id LIKE 'next:%'`;
      await database`DELETE FROM system_monitoring_presence WHERE seen_at < NOW() - INTERVAL '25 hours'`;
    }
  } catch {
    // La telemetría no debe afectar a las operaciones de negocio.
    nextWriteAt = Date.now() + minuteMs;
  } finally {
    writing = false;
  }
}

export function monitorRoute<Args extends unknown[], Result extends Response | undefined>(
  endpoint: string,
  handler: (...args: Args) => Promise<Result>,
) {
  return async (...args: Args): Promise<Result> => {
    const startedAt = performance.now();
    let status = 500;
    try {
      const response = await handler(...args);
      status = response?.status ?? 500;
      return response;
    } finally {
      if (process.env.NODE_ENV !== "test" && process.env.MONITORING_ENABLED !== "false") {
        const duration = Math.min(bounds[bounds.length - 1], Math.round(performance.now() - startedAt));
        const minute = Math.floor(Date.now() / minuteMs) * minuteMs;
        for (const key of pending.keys()) {
          if (key < minute - 5 * minuteMs) pending.delete(key);
        }
        const bucket = pending.get(minute) ?? { totals: totals(), endpoints: new Map<string, Totals>() };
        const endpointTotals = bucket.endpoints.get(endpoint) ?? totals();
        observe(bucket.totals, status, duration);
        observe(endpointTotals, status, duration);
        bucket.endpoints.set(endpoint, endpointTotals);
        pending.set(minute, bucket);
        if (Date.now() >= nextWriteAt) {
          try {
            after(flush);
          } catch {
            // Las llamadas directas a un handler pueden no tener un contexto de Next.
          }
        }
      }
    }
  };
}

export async function savePresence(userId: number, orgId: number, name: string, idleMs: number) {
  const seen = Date.now();
  const active = idleMs < 300_000 ? seen - idleMs : 0;
  await sql()`
    INSERT INTO system_monitoring_presence (user_id, org_id, display_name, seen_at, active_at)
    VALUES (${userId}, ${orgId}, ${name.slice(0, 200)}, ${new Date(seen).toISOString()}, ${new Date(active).toISOString()})
    ON CONFLICT (user_id) DO UPDATE SET org_id = EXCLUDED.org_id,
      display_name = EXCLUDED.display_name, seen_at = EXCLUDED.seen_at,
      active_at = GREATEST(system_monitoring_presence.active_at, EXCLUDED.active_at)
    WHERE system_monitoring_presence.seen_at < EXCLUDED.seen_at - INTERVAL '30 seconds'
  `;
}
