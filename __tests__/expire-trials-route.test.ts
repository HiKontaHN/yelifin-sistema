import { NextRequest } from "next/server";
import { GET } from "@/app/api/cron/expire-trials/route";

const mockSql = jest.fn();
jest.mock("@neondatabase/serverless", () => ({ neon: () => mockSql }));

const originalSecret = process.env.CRON_SECRET;

beforeEach(() => {
  mockSql.mockReset();
  process.env.CRON_SECRET = "trial-test-secret";
});

afterEach(() => {
  if (originalSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalSecret;
});

it("rechaza la solicitud sin autorización antes de consultar la base", async () => {
  const response = await GET(new NextRequest("http://localhost/api/cron/expire-trials"));
  expect(response.status).toBe(401);
  expect(mockSql).not.toHaveBeenCalled();
});

it("ejecuta la transición y devuelve la cantidad de pruebas convertidas", async () => {
  mockSql.mockResolvedValue([{ updated: 2 }]);
  const response = await GET(new NextRequest("http://localhost/api/cron/expire-trials", {
    headers: { authorization: "Bearer trial-test-secret" },
  }));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, updated: 2 });
  expect(mockSql.mock.calls[0][0].join("")).toContain("expire_trial_subscriptions()");
});
