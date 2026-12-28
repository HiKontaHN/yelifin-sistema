const mockEffect = jest.fn<void, [() => void | (() => void)]>();
const mockUpdateState = jest.fn();

jest.mock("react", () => ({
  ...jest.requireActual("react"),
  useEffect: (effect: () => void | (() => void)) => mockEffect(effect),
  useState: (initial: unknown) => [initial, mockUpdateState],
}));

import { useCatalogStock } from "@/hooks/use-catalog-stock";

const catalogId = "8bd6f0d1-9ab8-4d03-9a85-1a82b18145a1";
const itemId = "8bd6f0d1-9ab8-4d03-9a85-1a82b18145a2";
const stock = { [itemId]: 4 };

class CatalogSocket extends EventTarget {
  static connections: CatalogSocket[] = [];
  private closed = false;

  constructor() {
    super();
    CatalogSocket.connections.push(this);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.dispatchEvent(new Event("close"));
  }

  sendStock(quantity: number) {
    const data = JSON.stringify({ type: "stock", stock: { [itemId]: quantity } });
    this.dispatchEvent(Object.assign(new Event("message"), { data }));
  }
}

function setGlobal(name: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  return () => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  };
}

let browser: EventTarget;
let page: EventTarget & { visibilityState: string };
let fetchStock: jest.SpiedFunction<typeof fetch>;
let cleanup: (() => void) | undefined;
let restoreGlobals: Array<() => void>;

function mount(realtime = false) {
  useCatalogStock(catalogId, stock, realtime, true);
  cleanup = mockEffect.mock.calls[0][0]() ?? undefined;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  CatalogSocket.connections = [];
  browser = Object.assign(new EventTarget(), {
    setTimeout, clearTimeout, location: { origin: "https://hikonta.test" },
  });
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  restoreGlobals = [setGlobal("window", browser), setGlobal("document", page), setGlobal("WebSocket", CatalogSocket)];
  fetchStock = jest.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ type: "stock", stock }));
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  restoreGlobals.forEach((restore) => restore());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("pausa el respaldo HTTP al quedar inactivo u oculto y lo reanuda con actividad visible", async () => {
  mount();
  await jest.advanceTimersByTimeAsync(60_000);
  expect(fetchStock).toHaveBeenCalledTimes(5);

  await jest.advanceTimersByTimeAsync(600_000);
  expect(fetchStock).toHaveBeenCalledTimes(5);

  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  browser.dispatchEvent(new Event("keydown"));
  expect(fetchStock).toHaveBeenCalledTimes(5);

  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  await jest.advanceTimersByTimeAsync(0);
  expect(fetchStock).toHaveBeenCalledTimes(6);

  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  await jest.advanceTimersByTimeAsync(24_000);
  expect(fetchStock).toHaveBeenCalledTimes(6);
});

test("espacia los reintentos HTTP cuando falla Neon aunque siga habiendo actividad", async () => {
  fetchStock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  fetchStock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  mount();

  await jest.advanceTimersByTimeAsync(12_000);
  browser.dispatchEvent(new Event("pointerdown"));
  expect(fetchStock).toHaveBeenCalledTimes(1);

  await jest.advanceTimersByTimeAsync(12_000);
  expect(fetchStock).toHaveBeenCalledTimes(2);

  await jest.advanceTimersByTimeAsync(24_000);
  browser.dispatchEvent(new Event("keydown"));
  expect(fetchStock).toHaveBeenCalledTimes(2);

  await jest.advanceTimersByTimeAsync(24_000);
  expect(fetchStock).toHaveBeenCalledTimes(3);
  expect(mockUpdateState).toHaveBeenLastCalledWith("updated");
});

test("recibe cambios por WebSocket en reposo y cancela el respaldo al recuperar la conexión", async () => {
  jest.spyOn(Math, "random").mockReturnValue(0);
  mount(true);
  const socket = CatalogSocket.connections[0];
  socket.sendStock(3);
  await jest.advanceTimersByTimeAsync(40_000);
  socket.sendStock(2);
  await jest.advanceTimersByTimeAsync(30_000);
  socket.sendStock(1);

  expect(mockUpdateState).toHaveBeenCalledWith({ [itemId]: 1 });
  expect(fetchStock).not.toHaveBeenCalled();

  socket.close();
  expect(fetchStock).not.toHaveBeenCalled();
  let resolveHttp!: (response: Response) => void;
  fetchStock.mockReturnValueOnce(new Promise((resolve) => { resolveHttp = resolve; }));
  browser.dispatchEvent(new Event("pointerdown"));
  const signal = fetchStock.mock.calls[0][1]?.signal;
  expect(signal?.aborted).toBe(false);

  await jest.advanceTimersByTimeAsync(1_000);
  CatalogSocket.connections[1].sendStock(5);
  expect(signal?.aborted).toBe(true);
  resolveHttp(Response.json({ type: "stock", stock }));
  await jest.advanceTimersByTimeAsync(0);
  expect(mockUpdateState).toHaveBeenCalledWith({ [itemId]: 5 });
  expect(mockUpdateState).toHaveBeenLastCalledWith("live");
});
