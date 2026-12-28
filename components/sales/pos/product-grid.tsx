// components/sales/pos/product-grid.tsx
"use client";

import Image from "next/image";
import { useRef } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronLeft, ChevronRight, Minus, Package, Plus } from "lucide-react";
import type { CartItem } from "@/hooks/swr/use-sales";
import type { PosProduct } from "@/lib/pos-products";

const currencyFormatter = new Intl.NumberFormat("es-HN", {
  style: "currency",
  currency: "HNL",
  minimumFractionDigits: 0,
});

type Props = {
  products: PosProduct[];
  cart: CartItem[];
  onAdd: (product: PosProduct) => void;
  onDecrease: (productId: number) => void;
  search: string;
  isLoading: boolean;
  error?: string;
  page: number;
  hasMore: boolean;
  onPageChange: (page: number) => void;
  onRetry: () => void;
};

export function PosProductGrid({ products, cart, onAdd, onDecrease, search, isLoading, error, page, hasMore, onPageChange, onRetry }: Props) {
  const gridRef = useRef<HTMLDivElement>(null);
  const changePage = (nextPage: number) => {
    onPageChange(nextPage);
    gridRef.current?.scrollIntoView({ block: "start" });
  };

  if (isLoading) {
    return (
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3" aria-busy="true" aria-label="Cargando productos">
        {[0, 1, 2, 3, 4, 5].map((key) => <Skeleton key={key} className="aspect-square rounded-xl" />)}
      </div>
    );
  }

  const cartQuantities = new Map<number, { base: number; total: number }>();
  for (const item of cart) {
    const id = Number(item.product_id);
    const quantities = cartQuantities.get(id) ?? { base: 0, total: 0 };
    if (item.variant_id == null) quantities.base += item.quantity;
    quantities.total += item.quantity;
    cartQuantities.set(id, quantities);
  }

  return (
    <div ref={gridRef} className="mb-20 space-y-4">
      {error && products.length === 0 ? (
        <div className="space-y-3 py-10 text-center">
          <p role="status" className="text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>Reintentar</Button>
        </div>
      ) : products.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
          <Package className="mb-3 size-10 opacity-40" />
          <p className="text-sm">{search ? "No se encontraron productos" : "No hay productos con stock"}</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {products.map((product) => {
            const hasVariants = product.variants.length > 0;
            const quantities = cartQuantities.get(Number(product.id));
            const cartQty = quantities?.base ?? 0;
            const totalCartQty = quantities?.total ?? 0;
            return (
              <Card
                key={product.id}
                className="overflow-hidden cursor-pointer hover:shadow-md active:scale-[0.98] transition-all pb-0 pt-2"
                onClick={() => onAdd(product)}
              >
                <div className="relative aspect-square bg-muted flex items-center justify-center overflow-hidden">
                  {product.image_url ? (
                    <Image
                      src={product.image_url}
                      alt={product.name}
                      fill
                      className="object-cover"
                    />
                  ) : (
                    <Package className="size-8 text-muted-foreground/20" />
                  )}
                  {totalCartQty > 0 && (
                    <div className="absolute right-1.5 top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-bold text-primary-foreground shadow">
                      {totalCartQty}
                    </div>
                  )}
                  <div className="absolute bottom-1.5 left-1.5">
                  {product.is_service ? (
                    <Badge variant="outline" className="bg-blue-100 text-blue-700 border-blue-200 text-xs">
                      Servicio
                    </Badge>
                  ) : (
                    <Badge className="bg-green-100 text-green-700 border-green-200 text-xs" variant="outline">
                      Stock: {product.stock}
                    </Badge>
                  )}

                  </div>
                </div>
                <CardContent
                  className="flex cursor-default items-center justify-between gap-1.5 p-2.5 pt-0"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium line-clamp-2 break-words leading-tight">
                      {product.name}
                    </p>
                    <p className="text-sm font-bold text-primary mt-0.5">
                    {currencyFormatter.format(product.price)}
                    </p>
                  </div>
                  {!hasVariants && (
                    <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        className="size-6 rounded-full sm:size-7"
                        aria-label={`Restar una unidad de ${product.name}`}
                        disabled={cartQty === 0}
                        onClick={() => onDecrease(product.id)}
                      >
                        <Minus aria-hidden="true" />
                      </Button>
                      <span className="min-w-4 text-center text-xs font-medium tabular-nums" aria-live="polite">
                        {cartQty}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        className="size-6 rounded-full sm:size-7"
                        aria-label={`Agregar una unidad de ${product.name}`}
                        onClick={() => onAdd(product)}
                      >
                        <Plus aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      {(page > 1 || hasMore) && (
        <nav aria-label="Páginas de productos" className="flex items-center justify-center gap-3">
          <Button type="button" variant="outline" size="sm" disabled={page === 1} onClick={() => changePage(page - 1)}>
            <ChevronLeft aria-hidden="true" /> Anterior
          </Button>
          <span className="text-sm tabular-nums text-muted-foreground">Página {page}</span>
          <Button type="button" variant="outline" size="sm" disabled={!hasMore} onClick={() => changePage(page + 1)}>
            Siguiente <ChevronRight aria-hidden="true" />
          </Button>
        </nav>
      )}
    </div>
  );
}
