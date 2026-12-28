"use client";

import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { useAuth } from "@/hooks/use-auth";
import { useDebounce } from "@/hooks/use-debounce";
import type { PosProduct, PosProductsResponse } from "@/lib/pos-products";

async function fetchPosProducts(url: string): Promise<PosProductsResponse> {
  const response = await fetch(url);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "Error al cargar los productos de la venta");
  }
  return response.json();
}

export function usePosProducts({ warehouse, search, saleId, enabled = true }: {
  warehouse: number | "assigned";
  search: string;
  saleId?: number;
  enabled?: boolean;
}) {
  const { firebaseUser } = useAuth();
  const debouncedSearch = useDebounce(search.trim(), 250);
  const warehouseKey = `${warehouse}:${saleId ?? ""}`;
  const pageKey = JSON.stringify([warehouseKey, debouncedSearch]);
  const [position, setPosition] = useState({ key: pageKey, page: 1 });
  if (position.key !== pageKey) setPosition({ key: pageKey, page: 1 });
  const page = position.key === pageKey ? position.page : 1;

  const params = new URLSearchParams({ warehouse_id: String(warehouse), page: String(page) });
  if (debouncedSearch) params.set("search", debouncedSearch);
  if (saleId !== undefined) params.set("sale_id", String(saleId));

  const { data, isLoading, error, mutate } = useSWR<PosProductsResponse, Error>(
    firebaseUser && enabled ? `/api/inventory/pos?${params}` : null,
    fetchPosProducts,
    { revalidateOnFocus: false },
  );

  // El carrito conserva sus productos al buscar o cambiar de página dentro de la misma bodega.
  const [remembered, setRemembered] = useState<{ key: string; products: Map<number, PosProduct> }>(
    () => ({ key: warehouseKey, products: new Map() }),
  );
  useEffect(() => {
    if (!data) return;
    setRemembered((previous) => {
      const current = previous.key === warehouseKey ? previous.products : undefined;
      const products = new Map(current);
      for (const product of data.saleProducts) products.set(product.id, product);
      for (const product of data.data) {
        if (products.has(product.id)) products.set(product.id, product);
      }
      if (current?.size === products.size && Array.from(products).every(([id, product]) => current.get(id) === product)) {
        return previous;
      }
      return { key: warehouseKey, products };
    });
  }, [data, warehouseKey]);

  function rememberProduct(product: PosProduct) {
    setRemembered((previous) => {
      const current = previous.key === warehouseKey ? previous.products : undefined;
      if (current?.get(product.id) === product) return previous;
      const products = new Map(current);
      products.set(product.id, product);
      return { key: warehouseKey, products };
    });
  }

  const productsById = useMemo(() => {
    const products = new Map(remembered.key === warehouseKey ? remembered.products : undefined);
    for (const product of data?.saleProducts ?? []) products.set(product.id, product);
    for (const product of data?.data ?? []) products.set(product.id, product);
    return products;
  }, [data, remembered, warehouseKey]);

  const products = useMemo(() => Array.from(productsById.values()), [productsById]);
  const inventory = useMemo(() => products.map((product) => ({
    product_id: product.id,
    base_avg_unit_cost: product.base_avg_unit_cost,
    variants_stock: product.variants.map((variant) => ({
      variant_id: variant.id,
      avg_unit_cost: variant.avg_unit_cost,
    })),
  })), [products]);

  const searching = debouncedSearch !== search.trim();
  return {
    products, productsById, inventory, rememberProduct,
    gridProps: {
      products: searching ? [] : data?.data ?? [],
      isLoading: isLoading || searching || (!data && !error && enabled),
      error: error?.message,
      page,
      hasMore: data?.hasMore ?? false,
      onPageChange: (nextPage: number) => setPosition({ key: pageKey, page: nextPage }),
      onRetry: () => { void mutate(); },
    },
  };
}
