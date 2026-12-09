// hooks/swr/use-transactions.ts
"use client";

import useSWR from "swr";
import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import type { Account } from "@/hooks/swr/use-accounts";
import type { AllCardTransaction, CreditCard } from "@/hooks/swr/use-credit-cards";

const KEY = "/api/transactions";

export type Transaction = {
  id: number;
  type: "INCOME" | "EXPENSE" | "TRANSFER";
  amount: number;
  category: string | null;
  description: string | null;
  reference_type: string | null;
  reference_id: number | null;
  occurred_at: string;
  effective_date: string;
  account_id: number;
  account_name: string;
  account_type: string;
  to_account_id: number | null;
  to_account_name: string | null;
  deleted_at: string | null;
};

export type TransactionTotals = {
  income: number;
  expense: number;
  transfer: number;
  count: number;
};

export type CreateTransactionInput = {
  type: "INCOME" | "EXPENSE" | "TRANSFER";
  account_id: number;
  to_account_id?: number;
  amount: number;
  category?: string | null;
  description?: string | null;
  occurred_at?: string;
  effective_date?: string;
  create_receivable?: boolean;
  customer_id?: number;
  due_date?: string;
};

export type UpdateTransactionInput = {
  amount?: number;
  account_id?: number;
  to_account_id?: number;
  category?: string | null;
  description?: string | null;
  occurred_at?: string;
  effective_date?: string;
};

export type TransactionPeriod = { year: number; month: number };

type TransactionsViewFilters = {
  source?: "all" | "account" | "credit_card";
  account_id?: number;
  card_id?: number;
  month?: number;
  year?: number;
  date?: string;
  from?: string;
  to?: string;
  type?: string;
  category?: string;
  search?: string;
};

function useAuthFetch() {
  return async (url: string, options: RequestInit = {}) => {
    const res = await fetch(url, {
      ...options,
      headers: { "Content-Type": "application/json", ...options.headers },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Error en la solicitud");
    }
    return res.json();
  };
}

export function useTransactions(filters?: {
  account_id?: number;
  month?: number;
  year?: number;
  date?: string;
  type?: string;
  search?: string;
  /** false = no consulta el endpoint (p. ej. cuando la vista solo muestra tarjetas) */
  enabled?: boolean;
}) {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();

  const params = new URLSearchParams();
  if (filters?.account_id) params.set("account_id", String(filters.account_id));
  if (filters?.month)      params.set("month",      String(filters.month));
  if (filters?.year)       params.set("year",        String(filters.year));
  if (filters?.date)       params.set("date",        filters.date);
  if (filters?.type && filters.type !== "all") params.set("type", filters.type);
  if (filters?.search)     params.set("search",      filters.search);

  const url = `${KEY}?${params.toString()}`;

  const { data, isLoading, error, mutate } = useSWR(
    firebaseUser && filters?.enabled !== false ? url : null,
    (u: string) => authFetch(u),
    {
      revalidateOnFocus:  false,
      dedupingInterval:   5 * 60_000,
    }
  );

  return {
    transactions: (data?.data   ?? []) as Transaction[],
    totals:       (data?.totals ?? { income: 0, expense: 0, transfer: 0, count: 0 }) as TransactionTotals,
    isLoading,
    error:        error?.message ?? null,
    mutate,
  };
}

/**
 * Carga en una sola solicitud todos los datos necesarios por la pantalla de
 * transacciones. El endpoint ejecuta sus consultas independientes en paralelo.
 */
export function useTransactionsView(filters?: TransactionsViewFilters) {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();

  const params = new URLSearchParams();
  if (filters?.source) params.set("source", filters.source);
  if (filters?.account_id) params.set("account_id", String(filters.account_id));
  if (filters?.card_id) params.set("card_id", String(filters.card_id));
  if (filters?.month) params.set("month", String(filters.month));
  if (filters?.year) params.set("year", String(filters.year));
  if (filters?.date) params.set("date", filters.date);
  if (filters?.from) params.set("from", filters.from);
  if (filters?.to) params.set("to", filters.to);
  if (filters?.type && filters.type !== "all") params.set("type", filters.type);
  if (filters?.category !== undefined) params.set("category", filters.category);
  if (filters?.search) params.set("search", filters.search);

  const query = params.toString();
  const url = `/api/finances/transactions-view${query ? `?${query}` : ""}`;
  const { data, isLoading, error, mutate } = useSWR(
    firebaseUser ? url : null,
    (requestUrl: string) => authFetch(requestUrl),
    { revalidateOnFocus: false, dedupingInterval: 5 * 60_000 },
  );

  return {
    transactions: (data?.data?.transactions ?? []) as Transaction[],
    creditCardTransactions: (data?.data?.credit_card_transactions ?? []) as AllCardTransaction[],
    periods: (data?.data?.periods ?? []) as TransactionPeriod[],
    accounts: (data?.data?.accounts ?? []) as Account[],
    creditCards: (data?.data?.credit_cards ?? []) as CreditCard[],
    totals: (data?.totals ?? { income: 0, expense: 0, transfer: 0, count: 0 }) as TransactionTotals,
    isLoading,
    error: error?.message ?? null,
    mutate,
  };
}

export function useTransactionPeriods() {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();

  const { data, isLoading } = useSWR(
    firebaseUser ? "/api/transactions/periods" : null,
    (u: string) => authFetch(u),
    { revalidateOnFocus: false, dedupingInterval: 300_000 }
  );

  return {
    periods:   (data?.data ?? []) as TransactionPeriod[],
    isLoading,
  };
}

export function useCreateTransaction() {
  const authFetch = useAuthFetch();
  const [isCreating, setIsCreating] = useState(false);

  const createTransaction = async (input: CreateTransactionInput) => {
    setIsCreating(true);
    try {
      return await authFetch(KEY, { method: "POST", body: JSON.stringify(input) });
    } finally {
      setIsCreating(false);
    }
  };

  return { createTransaction, isCreating };
}

export function useUpdateTransaction() {
  const authFetch = useAuthFetch();
  const [isUpdating, setIsUpdating] = useState(false);

  const updateTransaction = async (id: number, input: UpdateTransactionInput) => {
    setIsUpdating(true);
    try {
      return await authFetch(`${KEY}/${id}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      });
    } finally {
      setIsUpdating(false);
    }
  };

  return { updateTransaction, isUpdating };
}

export function useDeleteTransaction() {
  const authFetch = useAuthFetch();
  const [isDeleting, setIsDeleting] = useState(false);

  const deleteTransaction = async (id: number) => {
    setIsDeleting(true);
    try {
      return await authFetch(`${KEY}/${id}`, { method: "DELETE" });
    } finally {
      setIsDeleting(false);
    }
  };

  return { deleteTransaction, isDeleting };
}
