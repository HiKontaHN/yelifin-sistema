const mockSql = jest.fn();
const mockCreateUser = jest.fn();
const mockGetUser = jest.fn();
const mockEnsureOrg = jest.fn();
const mockVerifyIdToken = jest.fn();

jest.mock("@neondatabase/serverless", () => ({ neon: jest.fn(() => mockSql) }));
jest.mock("@/lib/firebase-admin", () => ({
  adminAuth: {
    createUser: mockCreateUser,
    getUser: mockGetUser,
    verifyIdToken: mockVerifyIdToken,
    deleteUser: jest.fn(),
  },
}));
jest.mock("@/lib/rate-limit", () => ({
  rateLimit: jest.fn(async () => ({ allowed: true, retryAfterSec: 0 })),
  sharedRateLimit: jest.fn(async () => ({ allowed: true, retryAfterSec: 0 })),
  getClientIP: jest.fn(() => "1.1.1.1"),
}));
jest.mock("@/lib/auth", () => ({ ensureOrgExists: mockEnsureOrg }));
jest.mock("@/lib/seed-default-categories", () => ({ seedDefaultCategories: jest.fn() }));
jest.mock("@/lib/partner-invites", () => ({ redeemPartnerInviteCode: jest.fn() }));
jest.mock("@/lib/db-transaction", () => ({
  withTransaction: (callback: (sql: typeof mockSql) => unknown) => callback(mockSql),
}));
jest.mock("@/lib/request-origin", () => ({
  hasValidRequestOrigin: (request: Request) => request.headers.get("origin") === "http://localhost",
}));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/auth/register/route";

const birthDate = "1992-02-29";

function registerRequest(password: unknown = "Prueba!248", dateOfBirth = birthDate) {
  return new NextRequest("http://localhost/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      email: "viejo@example.com",
      password,
      display_name: "Nuevo",
      business_name: "Negocio",
      date_of_birth: dateOfBirth,
    }),
  });
}

const writes = () =>
  mockSql.mock.calls
    .map((c) => (c[0] as TemplateStringsArray).join(" "))
    .filter((q) => /UPDATE users|INSERT INTO/i.test(q));

describe("POST /api/auth/register con correo ya existente en users", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSql.mockReset();
    mockGetUser.mockRejectedValue({ code: "auth/user-not-found" });
    mockCreateUser.mockResolvedValue({ uid: "new-uid" });
    mockEnsureOrg.mockResolvedValue({ orgId: 1 });
  });

  it.each([
    ["menos de ocho caracteres", "Aa!248"],
    ["sin mayúscula", "prueba!248"],
    ["sin minúscula", "PRUEBA!248"],
    ["con menos de tres números", "Prueba!24"],
    ["con una secuencia numérica", "Prueba!123"],
    ["sin carácter especial", "Prueba248"],
    ["con un valor que no es texto", 24812345],
  ])("rechaza una contraseña %s antes de crear un usuario", async (_case, password) => {
    const res = await POST(registerRequest(password));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "La contraseña no cumple los requisitos",
    });
    expect(mockCreateUser).not.toHaveBeenCalled();
  });

  it("rechaza (409) un huérfano de Firebase que ya tuvo organización y no reasigna la fila", async () => {
    mockSql.mockResolvedValueOnce([
      { id: 5, firebase_uid: "old-uid", is_active: true, had_org: true },
    ]);

    const res = await POST(registerRequest());

    expect(res.status).toBe(409);
    expect(mockCreateUser).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
    expect(mockEnsureOrg).not.toHaveBeenCalled();
  });

  it("rechaza (409) una fila desactivada aunque no tenga organización", async () => {
    mockSql.mockResolvedValueOnce([
      { id: 5, firebase_uid: "old-uid", is_active: false, had_org: false },
    ]);

    const res = await POST(registerRequest());

    expect(res.status).toBe(409);
    expect(mockCreateUser).not.toHaveBeenCalled();
  });

  it("guarda la fecha de nacimiento de un nuevo usuario sin devolverla", async () => {
    mockSql.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 42 }]).mockResolvedValueOnce([]);

    const res = await POST(registerRequest());

    expect(res.status).toBe(201);
    expect(writes()).toEqual(expect.arrayContaining([expect.stringMatching(/INSERT INTO users .*date_of_birth/i)]));
    expect(mockSql.mock.calls[1].slice(1)).toEqual(["new-uid", "viejo@example.com", "Nuevo", birthDate]);
    expect((await res.json()).data.user).not.toHaveProperty("date_of_birth");
  });

  it("rechaza un registro de menor de edad antes de guardar datos", async () => {
    const recentBirthDate = `${new Date().getUTCFullYear() - 1}-01-01`;

    const res = await POST(registerRequest("Prueba!248", recentBirthDate));

    expect(res.status).toBe(403);
    expect(mockCreateUser).not.toHaveBeenCalled();
    expect(mockSql).not.toHaveBeenCalled();
  });

  it("sigue re-vinculando un huérfano de registro fallido que nunca tuvo organización", async () => {
    mockSql
      .mockResolvedValueOnce([
        { id: 5, firebase_uid: "old-uid", is_active: true, had_org: false },
      ])
      .mockResolvedValue([]);

    const res = await POST(registerRequest());

    expect(res.status).toBe(201);
    expect(mockCreateUser).toHaveBeenCalled();
    expect(writes()).toEqual(expect.arrayContaining([expect.stringMatching(/UPDATE users[\s\S]*date_of_birth/i)]));
    expect(mockSql.mock.calls[1].slice(1)).toEqual(["new-uid", "Nuevo", birthDate, 5]);
  });
});

describe("POST /api/auth/register con Google", () => {
  function googleCheckRequest(origin = "http://localhost") {
    return new NextRequest("http://localhost/api/auth/register?check=google", {
      method: "POST",
      headers: { Origin: origin },
      body: JSON.stringify({ google_id_token: "google-token", email: "ignorado@example.com" }),
    });
  }

  function googleRequest(emailVerified = true, native = false) {
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: "google-uid",
      email: "Google@example.com",
      email_verified: emailVerified,
      firebase: { sign_in_provider: "google.com" },
      auth_time: Math.floor(Date.now() / 1000),
    });
    return new NextRequest("http://localhost/api/auth/register", {
      method: "POST",
      headers: native ? { Authorization: "Bearer google-token" } : { Origin: "http://localhost" },
      body: JSON.stringify({
        ...(!native && { google_id_token: "google-token" }),
        email: "ignorado@example.com",
        display_name: "Nuevo",
        business_name: "Negocio",
        date_of_birth: birthDate,
      }),
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockSql.mockReset();
    mockEnsureOrg.mockResolvedValue({ orgId: 1 });
  });

  it("crea la cuenta con el UID y correo verificados del token", async () => {
    mockSql.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 42 }]).mockResolvedValueOnce([]);

    const response = await POST(googleRequest());

    expect(response.status).toBe(201);
    expect(writes()).toEqual(expect.arrayContaining([expect.stringMatching(/INSERT INTO users .*date_of_birth/i)]));
    expect(mockSql.mock.calls[1].slice(1)).toEqual(["google-uid", "google@example.com", "Nuevo", birthDate]);
    expect((await response.json()).data.user).not.toHaveProperty("date_of_birth");
    expect(mockCreateUser).not.toHaveBeenCalled();
    expect(mockEnsureOrg).toHaveBeenCalledWith(42, "Negocio", expect.any(String), "HNL", expect.any(String), mockSql);
  });

  it("protege la cuenta existente con el mismo correo", async () => {
    mockSql.mockResolvedValueOnce([{ id: 5 }]);

    expect((await POST(googleRequest())).status).toBe(409);
    expect(writes()).toHaveLength(0);
    expect(mockEnsureOrg).not.toHaveBeenCalled();
  });

  it("acepta el token de Firebase como Bearer para el registro nativo", async () => {
    mockSql.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 42 }]).mockResolvedValueOnce([]);

    expect((await POST(googleRequest(true, true))).status).toBe(201);
    expect(mockVerifyIdToken).toHaveBeenCalledWith("google-token", true);
  });

  it("rechaza el registro con un correo sin verificar", async () => {
    expect((await POST(googleRequest(false))).status).toBe(401);
    expect(mockSql).not.toHaveBeenCalled();
  });

  it("detecta la cuenta de Google existente antes de enviar el formulario", async () => {
    googleRequest();
    mockSql.mockResolvedValueOnce([{ id: 5 }]);

    const response = await POST(googleCheckRequest());

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "google_account_exists" });
    expect(mockSql.mock.calls[0].slice(1)).toEqual(["google@example.com", "google-uid"]);
    expect(writes()).toHaveLength(0);
    expect(mockEnsureOrg).not.toHaveBeenCalled();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("permite continuar con una cuenta nueva sin crearla aún", async () => {
    googleRequest();
    mockSql.mockResolvedValueOnce([]);

    expect((await POST(googleCheckRequest())).status).toBe(204);
    expect(writes()).toHaveLength(0);
  });

  it("solo consulta cuentas con una identidad verificada y un origen permitido", async () => {
    googleRequest(false);

    expect((await POST(googleCheckRequest("https://example.com"))).status).toBe(403);
    expect(mockVerifyIdToken).not.toHaveBeenCalled();
    expect((await POST(googleCheckRequest())).status).toBe(401);
    expect(mockSql).not.toHaveBeenCalled();
  });
});
