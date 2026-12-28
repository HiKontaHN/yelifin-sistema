import { NextRequest } from "next/server";

const mockFindOrganization = jest.fn();
const mockStock = jest.fn();
const mockAttach = jest.fn();
const mockUpgrade = jest.fn();

jest.mock("@neondatabase/serverless", () => ({ neon: () => mockStock }));
jest.mock("@vercel/functions", () => ({
  upgradeWebSocket: (...args: unknown[]) => mockUpgrade(...args),
}));
jest.mock("@/lib/catalog-stock-realtime", () => ({
  attachCatalogStockSocket: (...args: unknown[]) => mockAttach(...args),
}));
jest.mock("@/lib/public-catalog-stock", () => ({
  ...jest.requireActual("@/lib/public-catalog-stock"),
  findPublicCatalogOrganization: (...args: unknown[]) => mockFindOrganization(...args),
}));

import { GET } from "@/app/api/catalog/[catalogId]/stock/route";

const catalogId = "8bd6f0d1-9ab8-4d03-9a85-1a82b18145a1";
const id = "8bd6f0d1-9ab8-4d03-9a85-1a82b18145a2";

function request(token = catalogId, headers?: HeadersInit) {
  return GET(
    new NextRequest(`http://localhost/api/catalog/${token}/stock`, { headers }),
    { params: Promise.resolve({ catalogId: token }) },
  );
}

describe("inventario consultable por enlace público", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("devuelve solo la disponibilidad y evita almacenarla en caché", async () => {
    mockStock.mockResolvedValue([{ stock: { [id]: 7 } }]);
    const response = await request();

    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ type: "stock", stock: { [id]: 7 } });
    expect(mockStock).toHaveBeenCalledWith(expect.anything(), catalogId);
  });

  it("comparte peticiones HTTP simultáneas del mismo catálogo sin guardar el resultado", async () => {
    let resolveStock!: (rows: unknown[]) => void;
    mockStock.mockReturnValueOnce(new Promise((resolve) => { resolveStock = resolve; }));
    const first = request();
    const second = request(catalogId.toUpperCase());
    await Promise.resolve();

    expect(mockStock).toHaveBeenCalledTimes(1);
    resolveStock([{ stock: { [id]: 7 } }]);
    const responses = await Promise.all([first, second]);
    await expect(Promise.all(responses.map((response) => response.json()))).resolves.toEqual([
      { type: "stock", stock: { [id]: 7 } },
      { type: "stock", stock: { [id]: 7 } },
    ]);

    mockStock.mockResolvedValueOnce([]);
    expect((await request()).status).toBe(404);
    expect(mockStock).toHaveBeenCalledTimes(2);
  });

  it("mantiene lecturas distintas por catálogo y reintenta después de un error", async () => {
    mockStock.mockRejectedValueOnce(new Error("Neon no disponible"));
    mockStock.mockResolvedValueOnce([{ stock: {} }]);

    const [failed, other] = await Promise.all([request(), request(id)]);
    expect(failed.status).toBe(503);
    expect(other.status).toBe(200);
    expect(mockStock).toHaveBeenNthCalledWith(1, expect.anything(), catalogId);
    expect(mockStock).toHaveBeenNthCalledWith(2, expect.anything(), id);

    mockStock.mockResolvedValueOnce([{ stock: {} }]);
    expect((await request()).status).toBe(200);
    expect(mockStock).toHaveBeenCalledTimes(3);
  });

  it("rechaza identificadores secuenciales y enlaces revocados", async () => {
    expect((await request("42")).status).toBe(404);
    expect(mockStock).not.toHaveBeenCalled();
    mockFindOrganization.mockResolvedValue(null);
    expect((await request(catalogId, { upgrade: "websocket" })).status).toBe(404);
    expect(mockUpgrade).not.toHaveBeenCalled();
  });

  it("limita la suscripción al negocio del enlace", async () => {
    mockFindOrganization.mockResolvedValue("17");
    const socket = {};
    mockUpgrade.mockImplementation(async (connect) => {
      connect(socket);
      return new Response(null, { status: 204 });
    });

    expect((await request(catalogId, { upgrade: "websocket", origin: "http://localhost" })).status).toBe(204);
    expect(mockAttach).toHaveBeenCalledWith(socket, catalogId, "17");
  });
});
