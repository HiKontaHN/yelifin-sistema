const mockSql = jest.fn();
const mockVerifyAuth = jest.fn();
const mockVerifyResourceLimit = jest.fn();

jest.mock("@neondatabase/serverless", () => ({
  neon: jest.fn(() => mockSql),
}));

jest.mock("@/lib/auth", () => ({
  verifyAuth: mockVerifyAuth,
  isAuthSuccess: jest.fn((result) => result.error === null),
  verifyResourceLimit: mockVerifyResourceLimit,
  createErrorResponse: jest.fn((message: string, status: number, needsUpgrade = false) =>
    Response.json({ error: message, needs_upgrade: needsUpgrade }, { status }),
  ),
}));

import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/onboarding/route";

const ownerAuth = {
  error: null,
  status: 200,
  data: {
    userId: 1,
    orgId: 7,
    isOwner: true,
    firebaseUid: "firebase-1",
    subscription: { planSlug: "gratis" },
  },
};

function onboardingRequest(body: Record<string, unknown> = {
  currency: "HNL",
  accounts: [{ name: "Efectivo", type: "CASH", balance: 100 }],
}) {
  return new NextRequest("http://localhost/api/onboarding", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function queryText(call: unknown[]) {
  return (call[0] as TemplateStringsArray).join(" ").replace(/\s+/g, " ").trim();
}

describe("/api/onboarding", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSql.mockReset();
    mockVerifyAuth.mockResolvedValue(ownerAuth);
    mockVerifyResourceLimit.mockResolvedValue({
      error: null,
      status: 200,
      withinLimit: true,
    });
  });

  it("mantiene el estado y el plan que usa el proxy", async () => {
    mockSql.mockResolvedValueOnce([{ onboarding_completed: true, currency: "USD" }]);

    const response = await GET(new NextRequest("http://localhost/api/onboarding"));

    await expect(response.json()).resolves.toEqual({
      data: { onboarding_completed: true, currency: "USD", plan_slug: "gratis" },
    });
  });

  it("rechaza a un miembro que no sea dueño antes de escribir", async () => {
    mockVerifyAuth.mockResolvedValue({
      ...ownerAuth,
      data: { ...ownerAuth.data, isOwner: false },
    });

    const response = await POST(onboardingRequest());

    expect(response.status).toBe(403);
    expect(mockVerifyResourceLimit).not.toHaveBeenCalled();
    expect(mockSql).not.toHaveBeenCalled();
  });

  it("rechaza repetir un onboarding ya completado", async () => {
    mockSql.mockResolvedValueOnce([{ industry_valid: true, org_exists: true, completed: false }]);

    const response = await POST(onboardingRequest());

    expect(response.status).toBe(409);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(mockSql).toHaveBeenCalledTimes(1);
  });

  it("guarda todo en una consulta y conserva las cuentas existentes", async () => {
    mockSql.mockResolvedValueOnce([{ industry_valid: true, org_exists: true, completed: true }]);

    const response = await POST(onboardingRequest({
      currency: " usd ",
      industry_id: 3,
      accounts: [
        { name: " Efectivo ", type: "cash", balance: "120.50" },
        { name: "Banco", type: "BANK" },
      ],
    }));

    expect(response.status).toBe(201);
    expect(mockVerifyResourceLimit).toHaveBeenCalledWith(7, "accounts");
    expect(mockSql).toHaveBeenCalledTimes(1);
    const [call] = mockSql.mock.calls;
    expect(call.slice(1, 5)).toEqual([3, 7, 1, "USD"]);
    expect(JSON.parse(call[5])).toEqual([
      { name: "Efectivo", type: "CASH", balance: 120.5 },
      { name: "Banco", type: "BANK", balance: 0 },
    ]);
    const statement = queryText(call);
    expect(statement).toContain("WHERE user_profile.onboarding_completed IS NOT TRUE");
    expect(statement).toContain("ON CONFLICT (org_id, name) DO NOTHING");
    expect(decodeURIComponent(response.headers.get("set-cookie") ?? ""))
      .toContain("hikonta_nav=1|gratis|firebase-1");
  });

  it("devuelve 400 cuando la industria ya no está activa", async () => {
    mockSql.mockResolvedValueOnce([{ industry_valid: false, org_exists: false, completed: false }]);
    const response = await POST(onboardingRequest({
      industry_id: 5,
      accounts: [{ name: "Efectivo", type: "CASH" }],
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: "Industria inválida" });
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("rechaza saldos inválidos antes de consultar la base", async () => {
    const response = await POST(onboardingRequest({
      accounts: [{ name: "Efectivo", type: "CASH", balance: "no es un saldo" }],
    }));

    expect(response.status).toBe(400);
    expect(mockVerifyResourceLimit).not.toHaveBeenCalled();
    expect(mockSql).not.toHaveBeenCalled();
  });

  it("no escribe cuando el plan alcanzó el límite de cuentas", async () => {
    mockVerifyResourceLimit.mockResolvedValue({
      error: "Has alcanzado el límite de cuentas para tu plan",
      status: 403,
      withinLimit: false,
      needsUpgrade: true,
    });

    const response = await POST(onboardingRequest());

    expect(response.status).toBe(403);
    expect(mockSql).not.toHaveBeenCalled();
  });
});
