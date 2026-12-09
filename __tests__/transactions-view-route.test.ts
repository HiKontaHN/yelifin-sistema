const mockSql = jest.fn();

jest.mock("@neondatabase/serverless", () => ({
  neon: jest.fn(() => mockSql),
}));

jest.mock("@/lib/auth", () => ({
  verifyAuth: jest.fn(async () => ({
    error: null,
    status: 200,
    data: {
      userId: 1,
      orgId: 7,
      roleId: 1,
      roleName: "Owner",
      isOwner: true,
    },
  })),
  isAuthSuccess: jest.fn(() => true),
  requireFeature: jest.fn(async () => null),
  createErrorResponse: jest.fn((message: string, status: number) =>
    Response.json({ error: message }, { status }),
  ),
}));

import { NextRequest } from "next/server";
import { GET } from "@/app/api/finances/transactions-view/route";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}

function collectQueries() {
  const queries: { sql: string; values: unknown[] }[] = [];
  mockSql.mockImplementation((strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join(" ").replace(/\s+/g, " ").trim();
    const fragment = { sql, values };
    if (!sql || sql.startsWith("AND ")) return fragment;
    queries.push(fragment);
    return Promise.resolve([]);
  });
  return queries;
}

describe("GET /api/finances/transactions-view", () => {
  beforeEach(() => {
    mockSql.mockReset();
  });

  it("inicia los seis bloques de datos en paralelo y conserva el contrato de la vista", async () => {
    const transactions = deferred<Record<string, unknown>[]>();
    const totals = deferred<Record<string, unknown>[]>();
    const cardTransactions = deferred<Record<string, unknown>[]>();
    const periods = deferred<Record<string, unknown>[]>();
    const accounts = deferred<Record<string, unknown>[]>();
    const cards = deferred<Record<string, unknown>[]>();
    const started = new Set<string>();

    mockSql.mockImplementation((strings: TemplateStringsArray) => {
      const query = strings.join(" ").replace(/\s+/g, " ").trim();

      // Fragmentos condicionales interpolados por las consultas principales.
      if (!query || query.startsWith("AND ")) return query;

      if (query.includes("FROM transactions t") && query.includes("JOIN accounts a")) {
        started.add("transactions");
        return transactions.promise;
      }
      if (query.includes("SUM(CASE WHEN type = 'INCOME'")) {
        started.add("totals");
        return totals.promise;
      }
      if (query.includes("FROM credit_card_transactions cct")) {
        started.add("cardTransactions");
        return cardTransactions.promise;
      }
      if (query.includes("available_periods")) {
        started.add("periods");
        return periods.promise;
      }
      if (query.includes("FROM accounts") && query.includes("is_active = TRUE")) {
        started.add("accounts");
        return accounts.promise;
      }
      if (query.includes("FROM credit_cards") && query.includes("is_active = TRUE")) {
        started.add("cards");
        return cards.promise;
      }

      throw new Error(`Consulta inesperada: ${query}`);
    });

    const responsePromise = GET(new NextRequest(
      "http://localhost/api/finances/transactions-view?month=10&year=2026&source=all",
    ));
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(started).toEqual(new Set([
      "transactions",
      "totals",
      "cardTransactions",
      "periods",
      "accounts",
      "cards",
    ]));

    transactions.resolve([{ id: 1, type: "INCOME", amount: "100" }]);
    totals.resolve([{
      total_income: "100",
      total_expense: "30",
      total_transfer: "10",
      total_count: 3,
    }]);
    cardTransactions.resolve([{ id: 2, type: "CHARGE", amount: "30" }]);
    periods.resolve([{ year: 2026, month: 10 }]);
    accounts.resolve([{ id: 4, name: "Banco", balance: "500" }]);
    cards.resolve([{ id: 5, name: "Visa", balance: "30" }]);

    const response = await responsePromise;
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.totals).toEqual({ income: 100, expense: 30, transfer: 10, count: 3 });
    expect(body.data).toMatchObject({
      transactions: [{ id: 1, type: "INCOME", amount: "100" }],
      credit_card_transactions: [{ id: 2, type: "CHARGE", amount: "30" }],
      periods: [{ year: 2026, month: 10 }],
      accounts: [{ id: 4, name: "Banco", balance: "500" }],
      credit_cards: [{ id: 5, name: "Visa", balance: "30" }],
    });
  });

  it.each(["Honorarios O'Hara", ""])(
    "aplica la categoría %j a cuentas, totales y tarjetas junto con la búsqueda",
    async (category) => {
      const queries = collectQueries();

      const params = new URLSearchParams({ source: "all", search: "abono", category });
      const response = await GET(new NextRequest(`http://localhost/api/finances/transactions-view?${params}`));
      expect(response.status).toBe(200);

      for (const [query, alias] of [
        [queries.find(({ sql }) => sql.includes("SELECT t.id, t.type")), "t"],
        [queries.find(({ sql }) => sql.includes("AS total_income")), "t"],
        [queries.find(({ sql }) => sql.includes("SELECT cct.id")), "cct"],
      ] as const) {
        expect(query?.values).toEqual(expect.arrayContaining([
          7,
          { sql: `AND COALESCE(BTRIM(${alias}.category), '') =`, values: [category] },
          expect.objectContaining({
            sql: expect.stringContaining(`${alias}.description ILIKE`),
            values: expect.arrayContaining(["%abono%"]),
          }),
        ]));
      }
    },
  );

  it("incluye ingresos referenciados a ventas y excluye movimientos de tarjeta al elegir Ventas", async () => {
    const queries = collectQueries();
    const response = await GET(new NextRequest(
      "http://localhost/api/finances/transactions-view?type=INCOME&category=Ventas",
    ));
    expect(response.status).toBe(200);
    const accountQueries = queries.filter(({ sql }) => sql.includes("FROM transactions t"));
    expect(accountQueries).toHaveLength(2);
    for (const { values } of accountQueries) {
      expect(values).toEqual(expect.arrayContaining([
        { sql: "AND (COALESCE(BTRIM(t.category), '') = OR t.reference_type = 'SALE')", values: ["Ventas"] },
        { sql: "AND t.type =", values: ["INCOME"] },
      ]));
    }
    expect(queries.some(({ sql }) => sql.includes("FROM credit_card_transactions cct"))).toBe(false);
  });

  it("aplica el rango de fechas inclusivo a cuentas, totales y tarjetas", async () => {
    const queries = collectQueries();
    const response = await GET(new NextRequest(
      "http://localhost/api/finances/transactions-view?from=2026-11-24&to=2026-11-30&month=12&year=2026",
    ));
    expect(response.status).toBe(200);
    const movements = queries.filter(({ sql }) => sql.includes("FROM transactions t") || sql.includes("FROM credit_card_transactions cct"));
    expect(movements).toHaveLength(3);
    for (const { values } of movements) {
      expect(values).toEqual(expect.arrayContaining([expect.objectContaining({
        values: ["2026-11-24", "2026-12-01"],
      })]));
    }
  });

  it("rechaza rangos incompletos, invertidos o inválidos", async () => {
    for (const query of ["from=2026-12-01", "from=2026-12-02&to=2026-12-01", "from=2026-02-29&to=2026-03-01"]) {
      const response = await GET(new NextRequest(`http://localhost/api/finances/transactions-view?${query}`));
      expect(response.status).toBe(400);
    }
    expect(mockSql).not.toHaveBeenCalled();
  });
});
