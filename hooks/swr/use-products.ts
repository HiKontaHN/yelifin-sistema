// hooks/swr/use-products.ts
'use client';

import useSWR, { useSWRConfig } from 'swr';
import useSWRMutation from 'swr/mutation';
import { useAuth } from '@/hooks/use-auth';
import type { InventoryItem } from '@/hooks/swr/use-inventory';
import { Product, ProductVariant } from '@/types';
import { useMemo, useState } from 'react';

const KEY = '/api/products';

// ── Tipos ──────────────────────────────────────────────────────────────

export type ProductsResponse = {
  data: Product[];
  total: number;
};

export type ProductResponse = {
  data: Product;
};

export type VariantResponse = {
  data: ProductVariant;
};

export type CreateProductInput = {
  name: string;
  product_category_id?: number | null;
  description?: string;
  sku?: string;
  price: number;
  image_url?: string | null;
  is_service?: boolean;
  service_cost?: number;
};

export type UpdateProductInput = Partial<CreateProductInput> & {
  is_active?: boolean;
};

export type CreateVariantInput = {
  variant_name: string;
  sku?: string;
  attributes?: Record<string, string> | null;
  price_override?: number | null;
  image_url?: string | null;
  /**
   * Solo al crear la PRIMERA variante de un producto con stock base:
   * convierte ese stock en una variante con este nombre (migra los lotes).
   */
  base_conversion?: { variant_name: string; sku?: string };
};

export type UpdateVariantInput = Partial<CreateVariantInput> & {
  is_active?: boolean;
};

// ── Helper interno para fetch autenticado ─────────────────────────────

function useAuthFetch() {
  return async (url: string, options: RequestInit = {}) => {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error en la solicitud');
    }

    return res.json();
  };
}

// ── useProducts — listar todos ─────────────────────────────────────────

export function useProducts({ includeStock = true } = {}) {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();
  const url = includeStock ? KEY : `${KEY}?include_stock=false`;

  const { data, error, isLoading, mutate } = useSWR<ProductsResponse>(
    firebaseUser ? url : null,
    (url: string) => authFetch(url),
    {
      revalidateOnFocus: false,
      dedupingInterval:  5 * 60_000,
    }
  );

  return {
    products:  data?.data  ?? [],
    total:     data?.total ?? 0,
    isLoading,
    error:     error?.message ?? null,
    mutate,
  };
}

export function usePosProducts(inventory: InventoryItem[], search: string) {
  const { products } = useProducts({ includeStock: false });
  const inventoryByProductId = useMemo(
    () => new Map(inventory.map((item) => [String(item.product_id), item])),
    [inventory],
  );
  const availableProducts = useMemo(() => {
    const query = search.toLowerCase();
    return products
      .filter((product) =>
        product.name.toLowerCase().includes(query) ||
        product.sku?.toLowerCase().includes(query),
      )
      .map((product) => ({
        ...product,
        stock: Number(inventoryByProductId.get(String(product.id))?.stock ?? 0),
      }))
      .filter((product) => product.is_service || product.stock > 0);
  }, [products, inventoryByProductId, search]);

  return { products, availableProducts, inventoryByProductId };
}

export function useRevalidateProductLists() {
  const { mutate } = useSWRConfig();
  return () => mutate((key) => typeof key === 'string' && (key === KEY || key.startsWith(`${KEY}?`)));
}

// ── useProduct — uno por id ────────────────────────────────────────────

export function useProduct(id: number | null) {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();

  const { data, error, isLoading, mutate } = useSWR<ProductResponse>(
    firebaseUser && id ? `${KEY}/${id}` : null,
    (url: string) => authFetch(url),
  );

  return {
    product:   data?.data ?? null,
    isLoading,
    error:     error?.message ?? null,
    mutate,
  };
}

// ── useCreateProduct ───────────────────────────────────────────────────

export function useCreateProduct() {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();

  const { trigger, isMutating } = useSWRMutation(
    firebaseUser ? KEY : null,
    (_url: string, { arg }: { arg: CreateProductInput }) =>
      authFetch(KEY, { method: 'POST', body: JSON.stringify(arg) }),
  );

  const createProduct = async (input: CreateProductInput): Promise<Product> => {
    const result: ProductResponse = await trigger(input);
    return result.data;
  };

  return { createProduct, isCreating: isMutating };
}

// ── useUpdateProduct ───────────────────────────────────────────────────

export function useUpdateProduct(id: number | null) {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();

  const { trigger, isMutating } = useSWRMutation(
    firebaseUser && id ? `${KEY}/${id}` : null,
    (_url: string, { arg }: { arg: UpdateProductInput }) =>
      authFetch(`${KEY}/${id}`, { method: 'PATCH', body: JSON.stringify(arg) }),
  );

  const updateProduct = async (input: UpdateProductInput): Promise<Product> => {
    const result: ProductResponse = await trigger(input);
    return result.data;
  };

  return { updateProduct, isUpdating: isMutating };
}

// ── useDeleteProduct ───────────────────────────────────────────────────

export function useDeleteProduct() {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();
  const [isDeleting, setIsDeleting] = useState(false);

  const deleteProduct = async (id: number): Promise<void> => {
    setIsDeleting(true);
    try {
      await authFetch(`${KEY}/${id}`, { method: 'DELETE' });
    } finally {
      setIsDeleting(false);
    }
  };

  return { deleteProduct, isDeleting };
}

// ── useCreateVariant ───────────────────────────────────────────────────

export function useCreateVariant(productId: number | null) {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();

  const { trigger, isMutating } = useSWRMutation(
    firebaseUser && productId ? `${KEY}/${productId}/variants` : null,
    (_url: string, { arg }: { arg: CreateVariantInput }) =>
      authFetch(`${KEY}/${productId}/variants`, {
        method: 'POST',
        body: JSON.stringify(arg),
      }),
  );

  const createVariant = async (input: CreateVariantInput): Promise<ProductVariant> => {
    const result: VariantResponse = await trigger(input);
    return result.data;
  };

  return { createVariant, isCreating: isMutating };
}

// ── useUpdateVariant ───────────────────────────────────────────────────

export function useUpdateVariant(productId: number | null, variantId: number | null) {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();

  const { trigger, isMutating } = useSWRMutation(
    firebaseUser && productId && variantId
      ? `${KEY}/${productId}/variants/${variantId}`
      : null,
    (_url: string, { arg }: { arg: UpdateVariantInput }) =>
      authFetch(`${KEY}/${productId}/variants/${variantId}`, {
        method: 'PATCH',
        body: JSON.stringify(arg),
      }),
  );

  const updateVariant = async (input: UpdateVariantInput): Promise<ProductVariant> => {
    const result: VariantResponse = await trigger(input);
    return result.data;
  };

  return { updateVariant, isUpdating: isMutating };
}

// ── useDeleteVariant ───────────────────────────────────────────────────

export function useDeleteVariant() {
  const { firebaseUser } = useAuth();
  const authFetch = useAuthFetch();
  const [isDeleting, setIsDeleting] = useState(false);

  const deleteVariant = async (
    productId: number,
    variantId: number,
  ): Promise<void> => {
    setIsDeleting(true);
    try {
      await authFetch(`${KEY}/${productId}/variants/${variantId}`, {
        method: 'DELETE',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return { deleteVariant, isDeleting };
}
