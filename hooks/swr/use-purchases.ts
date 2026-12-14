// hooks/swr/use-purchases.ts
'use client';

import useSWR, { useSWRConfig } from 'swr';
import { useState } from 'react';
import { useAuth } from '@/hooks/use-auth';

const KEY = '/api/purchases';
const PENDING_KEY = `${KEY}?status=PENDING&with_items=true`;

export type PurchaseItem = {
  product_id: number;
  product_name?: string; // ← nuevo, opcional para mostrar en el resumen
  quantity: number;
  unit_cost_usd: number;
  unit_cost: number;
  total_cost: number;
};

export type CreatePurchaseInput = {
  account_id?: number;
  credit_card_id?: number;
  shipping_account_id?: number;
  warehouse_id?: number;
  currency: 'USD' | 'HNL';
  exchange_rate: number;
  shipping: number;
  notes?: string;
  purchased_at?: string;
  purchase_date?: string;
  status?: 'PENDING' | 'COMPLETED';
  // Ya se pagó antes de usar la plataforma — no requiere account_id/
  // credit_card_id y no genera ningún movimiento financiero.
  already_paid?: boolean;
  items: Omit<PurchaseItem, 'unit_cost' | 'total_cost'>[];
};

export type Purchase = {
  id: number;
  public_id: string;
  import_batch_id?: string | null;
  account_id: number | null;
  account_name: string | null;
  shipping_account_id: number | null;
  shipping_account_name: string | null;
  currency: string;
  exchange_rate: number;
  subtotal: number | null; // null sin show_costs
  shipping: number | null; // null sin show_costs
  total: number | null;    // null sin show_costs
  status: 'PENDING' | 'COMPLETED';
  is_paid: boolean;
  purchased_at: string;
  purchase_date: string;
  notes: string | null;
  created_at: string;
  items_count: number;
};

export type PurchaseItemDetail = {
  id: number;
  product_id: number;
  variant_id: number | null;
  product_name: string;
  variant_name: string | null;
  quantity: number;
  unit_cost: number | null;     // null sin show_costs
  unit_cost_usd: number | null; // null sin show_costs
  total_cost: number | null;
  inventory_batch_id: number | null;
  consumed_quantity: number;
};

export type PurchaseWithItems = Purchase & {
  items: PurchaseItemDetail[];
};

// Devuelto por GET /api/purchases/:id — si la compra vino de una
// importación de Excel, agrupa todas las filas de esa misma ejecución.
// account_name/status son null cuando el grupo mezcla varios valores.
export type PurchaseDetail = {
  id: number;
  public_id: string | null;
  is_group: boolean;
  batches_count: number;
  account_id: number | null;
  account_name: string | null;
  shipping_account_id: number | null;
  shipping_account_name: string | null;
  status: 'PENDING' | 'COMPLETED' | null;
  exchange_rate: number | null;
  is_paid: boolean | null;
  warehouse_id: number | null;
  purchased_at: string;
  purchase_date: string;
  notes: string | null;
  currency: string;
  subtotal: number | null;
  shipping: number | null;
  total: number | null;
  items: PurchaseItemDetail[];
};

function useAuthFetch() {
  return async (url: string, options: RequestInit = {}) => {
    const res = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error en la solicitud');
    }
    return res.json();
  };
}

export function usePurchases() {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();
  const { data, error, isLoading, mutate } = useSWR(
    firebaseUser ? KEY : null,
    (url: string) => authFetch(url),
     {
      revalidateOnFocus:    false,
      dedupingInterval:     5 * 60_000,
    }
  );
  return {
    purchases: (data?.data ?? []) as Purchase[],
    total:     data?.total ?? 0,
    isLoading,
    error:     error?.message ?? null,
    mutate,
  };
}

export function useCreatePurchase() {
  const authFetch = useAuthFetch();
  const [isCreating, setIsCreating] = useState(false);
  const createPurchase = async (input: CreatePurchaseInput) => {
    setIsCreating(true);
    try {
      return await authFetch(KEY, { method: 'POST', body: JSON.stringify(input) });
    } finally {
      setIsCreating(false);
    }
  };
  return { createPurchase, isCreating };
}

export function usePendingPurchases() {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();
  const { data, error, isLoading, mutate } = useSWR(
    firebaseUser ? PENDING_KEY : null,
    (url: string) => authFetch(url),
    {
      revalidateOnFocus: false,
      dedupingInterval:  5 * 60_000,
    }
  );
  return {
    purchases: (data?.data ?? []) as PurchaseWithItems[],
    total:     data?.total ?? 0,
    isLoading,
    error:     error?.message ?? null,
    mutate,
  };
}

export function useRefreshPendingPurchases() {
  const authFetch = useAuthFetch();
  const { mutate } = useSWRConfig();
  return () => mutate(PENDING_KEY, () => authFetch(PENDING_KEY), { revalidate: false, throwOnError: false });
}

export function useCancelPurchase() {
  const authFetch = useAuthFetch();
  const [isCancelling, setIsCancelling] = useState(false);
  const cancelPurchase = async (id: number) => {
    setIsCancelling(true);
    try {
      return await authFetch(`${KEY}/${id}`, { method: 'DELETE' });
    } finally {
      setIsCancelling(false);
    }
  };
  return { cancelPurchase, isCancelling };
}

type ManagePurchaseImportGroupInput = {
  action: 'confirm' | 'delete';
  rows: { id: number; shipping?: number }[];
  shipping_account_id?: number;
  shipping_credit_card_id?: number;
};

export function useManagePurchaseImportGroup() {
  const authFetch = useAuthFetch();
  const { mutate } = useSWRConfig();
  const [isWorking, setIsWorking] = useState(false);
  const manageImportGroup = async (batchId: string, input: ManagePurchaseImportGroupInput) => {
    setIsWorking(true);
    try {
      const result = await authFetch(`${KEY}/import-groups/${batchId}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
      void mutate(
        (key) => typeof key === 'string' && (
          key.startsWith('/api/transactions') ||
          key.startsWith('/api/finances') ||
          key.startsWith('/api/credit-card-transactions') ||
          key.startsWith('/api/credit-cards/')
        ),
        undefined,
        { revalidate: true, throwOnError: false },
      );
      return result;
    } finally {
      setIsWorking(false);
    }
  };
  return { manageImportGroup, isWorking };
}

export function usePurchase(id: number | null, options?: { edit?: boolean }) {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();
  const { data, error, isLoading, mutate } = useSWR(
    firebaseUser && id ? `${KEY}/${id}${options?.edit ? '?edit=true' : ''}` : null,
    (url: string) => authFetch(url),
    {
      revalidateOnFocus: false,
    }
  );
  return {
    purchase: (data?.data ?? null) as PurchaseDetail | null,
    isLoading,
    error:    error?.message ?? null,
    mutate,
  };
}

export type EditPurchaseItemInput = {
  item_id: number;
  quantity: number;
  unit_cost?: number;
  purchase_date?: string;
  purchased_at?: string;
  notes?: string | null;
};

export function useEditPurchaseItem(id: number | null) {
  const authFetch = useAuthFetch();
  const { mutate: globalMutate } = useSWRConfig();
  const [isEditing, setIsEditing] = useState(false);

  const editPurchaseItem = async (input: EditPurchaseItemInput) => {
    if (!id) throw new Error('ID de compra requerido');
    setIsEditing(true);
    try {
      const result = await authFetch(`${KEY}/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'edit', ...input }),
      });
      await globalMutate(
        (key) =>
          typeof key === 'string' && (
            key.startsWith('/api/purchases') ||
            key.startsWith('/api/accounts') ||
            key.startsWith('/api/finances') ||
            key.startsWith('/api/dashboard') ||
            key.startsWith('/api/inventory') ||
            key.startsWith('/api/products') ||
            key.startsWith('/api/sales')
          ),
        undefined,
        { revalidate: true },
      );
      return result;
    } finally {
      setIsEditing(false);
    }
  };

  return { editPurchaseItem, isEditing };
}

export function useConfirmPurchaseArrival(id: number | null) {
  const authFetch = useAuthFetch();
  const { mutate: globalMutate } = useSWRConfig();
  const [isConfirming, setIsConfirming] = useState(false);
  const confirmArrival = async (input: {
    shipping?: number;
    shipping_account_id?: number;
    shipping_credit_card_id?: number;
  }) => {
    if (!id) throw new Error('ID requerido');
    setIsConfirming(true);
    try {
      const result = await authFetch(`${KEY}/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
      await globalMutate(
        (key) =>
          typeof key === 'string' && (
            key.startsWith('/api/transactions') ||
            key.startsWith('/api/finances') ||
            key.startsWith('/api/credit-card-transactions') ||
            key.startsWith('/api/credit-cards/')
          ),
        undefined,
        { revalidate: true, throwOnError: false },
      );
      return result;
    } finally {
      setIsConfirming(false);
    }
  };
  return { confirmArrival, isConfirming };
}
