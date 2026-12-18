// components/sales/pos/mobile-cart-sheet.tsx
"use client";

import { useEffect, useId } from "react";
import type { ReactNode } from "react";
import { ShoppingCart, ChevronDown } from "lucide-react";
import type { CartItem } from "@/hooks/swr/use-sales";
import { useSheetDrag } from "@/hooks/use-sheet-drag";
import { cn } from "@/lib/utils";

const MOBILE_CART_MEDIA_QUERY = "(width < 64rem)";

const formatCurrency = (v: number) =>
  new Intl.NumberFormat("es-HN", {
    style: "currency",
    currency: "HNL",
    minimumFractionDigits: 0,
  }).format(v);

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  cart: CartItem[];
  total: number;
  children: ReactNode;
};

export function MobileCartSheet({
  open,
  onOpenChange,
  cart,
  total,
  children,
}: Props) {
  const bodyId = useId();
  const { sheetRef, preview, expanded, dragStyle, dragRegionProps } = useSheetDrag({
    open,
    onOpenChange,
    mediaQuery: MOBILE_CART_MEDIA_QUERY,
  });

  // Cierra al tocar el overlay — ignora portales de shadcn (Select, Dialog, etc.)
  useEffect(() => {
    if (!open) return;
    const handler = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[data-radix-popper-content-wrapper], [data-radix-portal], [role='listbox'], [role='dialog']")) return;

      if (sheetRef.current && !sheetRef.current.contains(target)) {
        onOpenChange(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, onOpenChange, sheetRef]);

  useEffect(() => {
    if (!open) return;
    const mobile = window.matchMedia(MOBILE_CART_MEDIA_QUERY);
    const closeOnDesktop = () => { if (!mobile.matches) onOpenChange(false); };
    if (!mobile.matches) {
      onOpenChange(false);
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    mobile.addEventListener("change", closeOnDesktop);
    return () => {
      document.body.style.overflow = previousOverflow;
      mobile.removeEventListener("change", closeOnDesktop);
    };
  }, [open, onOpenChange]);

  const itemCount = cart.reduce((acc, i) => acc + i.quantity, 0);

  return (
    <>
      {/* Overlay */}
      <div
        className={`fixed inset-0 bg-black/40 z-40 lg:hidden transition-opacity duration-300 ${
          open
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        }`}
      />

      {/* Sheet */}
      <div
        ref={sheetRef}
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex flex-col rounded-t-xl border-t-2 border-border bg-background shadow-[0_-12px_40px_rgba(0,0,0,0.25)] lg:hidden",
          open ? "translate-y-[var(--responsive-modal-offset,0px)]" : "translate-y-[calc(100%-4rem)]",
          expanded || preview?.height !== undefined ? "h-[var(--responsive-modal-height,calc(100dvh-8px))]" : "h-[88dvh]",
          !preview && "transition-[translate] duration-300 ease-out motion-reduce:transition-none",
        )}
        style={dragStyle}
      >
        {/* Handle + barra resumen — siempre visible, altura fija */}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          className={cn(
            "flex w-full shrink-0 cursor-pointer flex-col items-center pt-2.5 focus-visible:outline-2 focus-visible:outline-ring",
            open && "touch-none cursor-grab select-none active:cursor-grabbing",
          )}
          onClick={() => onOpenChange(!open)}
          {...dragRegionProps}
        >
          {/* Pill */}
          <span aria-hidden="true" className="mb-3 h-1 w-10 rounded-full bg-muted-foreground/25" />

          {/* Resumen */}
          <span className="flex w-full items-center justify-between border-b px-4 pb-3">
            <span className="flex items-center gap-2.5">
              <span className="relative">
                <ShoppingCart aria-hidden="true" className="size-5 text-muted-foreground" />
                {itemCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 bg-primary text-primary-foreground text-[10px] font-bold rounded-full size-4 flex items-center justify-center">
                    {itemCount > 9 ? "9+" : itemCount}
                  </span>
                )}
              </span>
              <span className="text-sm font-semibold">
                {cart.length === 0
                  ? "Carrito vacío"
                  : `${cart.length} producto${cart.length !== 1 ? "s" : ""}`}
              </span>
            </span>

            <span className="flex items-center gap-2">
              {cart.length > 0 && (
                <span className="text-base font-bold text-primary">
                  {formatCurrency(total)}
                </span>
              )}
              <ChevronDown
                aria-hidden="true"
                className={`size-4 text-muted-foreground transition-transform duration-300 ${
                  open ? "rotate-180" : "rotate-0"
                }`}
              />
            </span>
          </span>
        </button>

        {/* Contenido — ocupa el resto y scrollea nativamente sin barra visible */}
        <div
          id={bodyId}
          inert={!open}
          className={`min-h-0 flex-1 overflow-y-auto transition-opacity duration-300 ${
            open ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
          style={{
            scrollbarWidth: "none",
            msOverflowStyle: "none",
          } as React.CSSProperties}
        >
          <div className="px-4 py-3 space-y-3 pb-10">
            {children}
          </div>
        </div>
      </div>
    </>
  );
}
