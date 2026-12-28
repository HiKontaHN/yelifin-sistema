import { NextRequest } from "next/server";

const mockUseEffect = jest.fn<void, [() => () => void]>();
const mockVerifyAuth = jest.fn();
const mockSavePresence = jest.fn();

jest.mock("react", () => ({
  ...jest.requireActual("react"),
  useEffect: (effect: () => () => void) => mockUseEffect(effect),
}));
jest.mock("@/lib/auth", () => ({
  verifyAuth: (...args: unknown[]) => mockVerifyAuth(...args),
  isAuthSuccess: ({ error }: { error: string | null }) => error === null,
  createErrorResponse: (error: string, status: number) => Response.json({ error }, { status }),
}));
jest.mock("@/lib/monitoring", () => ({
  savePresence: (...args: unknown[]) => mockSavePresence(...args),
}));

import { POST } from "@/app/api/monitoring/presence/route";
import { MonitoringPresence } from "@/components/providers/monitoring-presence";

function presenceRequest(idleMs: number) {
  return new NextRequest("http://localhost/api/monitoring/presence", {
    method: "POST",
    body: JSON.stringify({ idleMs }),
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.replaceProperty(process, "env", { ...process.env, MONITORING_ENABLED: "true" });
});

afterEach(() => jest.restoreAllMocks());

test("ignora los pulsos inactivos de pestañas antiguas antes de consultar Neon", async () => {
  expect((await POST(presenceRequest(300_000))).status).toBe(204);
  expect(mockVerifyAuth).not.toHaveBeenCalled();
  expect(mockSavePresence).not.toHaveBeenCalled();
});

test("ignora los pulsos antes de consultar Neon si el monitoreo está desactivado", async () => {
  process.env.MONITORING_ENABLED = "false";

  expect((await POST(presenceRequest(0))).status).toBe(204);
  expect(mockVerifyAuth).not.toHaveBeenCalled();
  expect(mockSavePresence).not.toHaveBeenCalled();
});

test("autentica los pulsos activos antes de guardar presencia", async () => {
  mockVerifyAuth.mockResolvedValueOnce({ error: "No autorizado", status: 401 });
  mockVerifyAuth.mockResolvedValueOnce({
    error: null,
    data: { userId: 12, orgId: 9, displayName: "Usuario de prueba" },
  });

  expect((await POST(presenceRequest(0))).status).toBe(401);
  expect(mockSavePresence).not.toHaveBeenCalled();
  expect((await POST(presenceRequest(1_000))).status).toBe(204);
  expect(mockSavePresence).toHaveBeenCalledWith(12, 9, "Usuario de prueba", 1_000);
});

test("envía presencia por actividad visible, limita los pulsos entre pestañas y no sondea en reposo", () => {
  jest.useFakeTimers();
  const browser = Object.assign(new EventTarget(), { setInterval, clearInterval });
  const page = { visibilityState: "visible" };
  const storage = new Map<string, string>();
  const globals = {
    window: browser,
    document: page,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  };
  const originalGlobals = Object.entries(globals).map(([name, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    return { name, previous };
  });
  const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  const unmounts: Array<() => void> = [];
  mockUseEffect.mockImplementation((effect) => { unmounts.push(effect()); });

  try {
    MonitoringPresence();
    MonitoringPresence();
    browser.dispatchEvent(new Event("keydown"));
    expect(fetch).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(10 * 60_000);
    expect(fetch).toHaveBeenCalledTimes(1);

    page.visibilityState = "hidden";
    browser.dispatchEvent(new Event("focus"));
    expect(fetch).toHaveBeenCalledTimes(1);

    page.visibilityState = "visible";
    browser.dispatchEvent(new Event("pointerdown"));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith("/api/monitoring/presence", expect.objectContaining({
      body: JSON.stringify({ idleMs: 0 }),
    }));
  } finally {
    unmounts.forEach((unmount) => unmount());
    for (const { name, previous } of originalGlobals) {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    }
    jest.useRealTimers();
  }
});
