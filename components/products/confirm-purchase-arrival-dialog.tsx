// components/products/confirm-purchase-arrival-dialog.tsx
"use client";

import { useState, useEffect } from "react";
import { ResponsiveModal } from "@/components/shared/responsive-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Loader2, Truck, PackageCheck, AlertTriangle, Wallet, CreditCard } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useConfirmPurchaseArrival, Purchase } from "@/hooks/swr/use-purchases";
import { useCurrency } from "@/hooks/swr/use-currency";
import { formatCalendarDate } from "@/lib/date-utils";
import type { CreditCard as CreditCardData } from "@/hooks/swr/use-credit-cards";

type Account = { id: number; name: string; balance: number | null };

type Props = {
  purchase:     Purchase | null;
  accounts:     Account[];
  creditCards:  CreditCardData[];
  open:         boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess:    () => void;
};

export function ConfirmPurchaseArrivalDialog({
  purchase, accounts, creditCards, open, onOpenChange, onSuccess,
}: Props) {
  const { confirmArrival, isConfirming } = useConfirmPurchaseArrival(purchase?.id ?? null);
  const { format, symbol }               = useCurrency();

  const [newShipping,       setNewShipping]       = useState("");
  const [shippingPaymentSource, setShippingPaymentSource] = useState<string>("");
  const [paymentSourceError, setPaymentSourceError] = useState<string | null>(null);
  const [wantsShipping,     setWantsShipping]     = useState(false);

  useEffect(() => {
    if (open && purchase) {
      const hadShipping = Number(purchase.shipping ?? 0) > 0;
      setNewShipping(hadShipping ? String(purchase.shipping ?? 0) : "");
      setShippingPaymentSource(hadShipping ? "stored" : "");
      setPaymentSourceError(null);
      setWantsShipping(hadShipping);
    }
  }, [open, purchase]);

  if (!purchase) return null;

  const originalShipping = Number(purchase.shipping ?? 0);
  const parsedShipping   = (!wantsShipping && originalShipping === 0)
    ? 0
    : newShipping === "" ? 0 : Math.max(0, Number(newShipping));
  const shippingDelta    = parsedShipping - originalShipping;
  const newTotal         = Number(purchase.total ?? 0) + shippingDelta;
  const hasAdjustment    = shippingDelta !== 0;

  // Qué cuenta se muestra en el resumen del ajuste
  const selectedAccountId = shippingPaymentSource.startsWith("account:")
    ? Number(shippingPaymentSource.slice("account:".length))
    : null;
  const selectedCardId = shippingPaymentSource.startsWith("card:")
    ? Number(shippingPaymentSource.slice("card:".length))
    : null;
  const storedShippingName = purchase.shipping_account_name ?? purchase.account_name ?? null;
  const selectedAcc = selectedAccountId
    ? accounts.find((a) => a.id === selectedAccountId)
    : null;
  const selectedCard = selectedCardId
    ? creditCards.find((card) => card.id === selectedCardId)
    : null;
  const paymentSourceName = selectedCard
    ? `${selectedCard.name}${selectedCard.last_four ? ` ···· ${selectedCard.last_four}` : ""}`
    : selectedAcc?.name ?? (shippingPaymentSource === "stored" ? storedShippingName : null) ?? "Sin seleccionar";

  const handleConfirm = async () => {
    if (parsedShipping > 0 && originalShipping === 0 && !shippingPaymentSource) {
      setPaymentSourceError("Selecciona la cuenta o tarjeta que pagó el envío.");
      return;
    }
    try {
      await confirmArrival({
        shipping: newShipping === "" ? 0 : parsedShipping,
        ...(selectedAccountId ? { shipping_account_id: selectedAccountId } : {}),
        ...(selectedCardId ? { shipping_credit_card_id: selectedCardId } : {}),
      });
      toast.success("Inventario registrado exitosamente");
      onOpenChange(false);
      onSuccess();
    } catch (error: any) {
      toast.error(error.message || "Error al confirmar la llegada");
    }
  };

  const purchasedDate = formatCalendarDate(purchase.purchase_date ?? purchase.purchased_at, {
    day: "numeric", month: "short", year: "numeric",
  });

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(v) => !v && onOpenChange(false)}
      title="Confirmar llegada"
      icon={PackageCheck}
      subtitle={
        <>
          Compra del <span suppressHydrationWarning>{purchasedDate}</span> · {purchase.items_count} producto{purchase.items_count !== 1 ? "s" : ""}
        </>
      }
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isConfirming}
            className="flex-1 h-11"
          >
            Cancelar
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={isConfirming}
            className="flex-1 h-11 gap-2"
          >
            {isConfirming
              ? <><Loader2 className="size-4 animate-spin" />Registrando…</>
              : <><PackageCheck className="size-4" />Confirmar llegada</>
            }
          </Button>
        </>
      }
    >
          {/* Resumen original */}
          <div className="rounded-xl border bg-muted/20 p-3.5 space-y-2 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal productos</span>
              <span>{format(Number(purchase.subtotal ?? 0) - originalShipping)}</span>
            </div>
            {originalShipping > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>
                  Envío original
                  {storedShippingName && (
                    <span className="ml-1 text-xs">({storedShippingName})</span>
                  )}
                </span>
                <span>{format(originalShipping)}</span>
              </div>
            )}
            <Separator />
            <div className="flex justify-between font-semibold">
              <span>Total pagado</span>
              <span>{format(Number(purchase.total ?? 0))}</span>
            </div>
          </div>

          {/* Pregunta de envío */}
          {originalShipping === 0 ? (
            <div className="space-y-3">
              <Label className="text-sm font-medium flex items-center gap-1.5">
                <Truck className="size-3.5 text-muted-foreground" />
                ¿Llegó con costo de envío?
              </Label>
              <div className="flex items-center gap-4 border-b">
                <button
                  type="button"
                  onClick={() => {
                    setWantsShipping(false);
                    setNewShipping("");
                    setShippingPaymentSource("");
                    setPaymentSourceError(null);
                  }}
                  disabled={isConfirming}
                  className={cn(
                    "border-b-2 border-transparent px-0.5 pb-2 text-sm font-medium transition-colors",
                    !wantsShipping
                      ? "border-foreground text-foreground font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  No, sin envío
                </button>
                <button
                  type="button"
                  onClick={() => setWantsShipping(true)}
                  disabled={isConfirming}
                  className={cn(
                    "border-b-2 border-transparent px-0.5 pb-2 text-sm font-medium transition-colors",
                    wantsShipping
                      ? "border-foreground text-foreground font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  Sí, agregar envío
                </button>
              </div>

              {wantsShipping && (
                <div className="space-y-1.5">
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm font-medium">
                      {symbol}
                    </span>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={newShipping}
                      onChange={(e) => setNewShipping(e.target.value)}
                      disabled={isConfirming}
                      className="h-11 pl-8 text-base"
                      autoFocus
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Se distribuye entre las {purchase.items_count} línea{purchase.items_count !== 1 ? "s" : ""} de productos.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label className="text-sm font-medium flex items-center gap-1.5">
                <Truck className="size-3.5 text-muted-foreground" />
                Costo de envío real
                <span className="text-xs text-muted-foreground font-normal">
                  · original: {format(originalShipping)}
                </span>
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm font-medium">
                  {symbol}
                </span>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={newShipping}
                  onChange={(e) => setNewShipping(e.target.value)}
                  disabled={isConfirming}
                  className="h-11 pl-8 text-base"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Se distribuye entre todas las unidades.
              </p>
            </div>
          )}

          {/* Fuente de pago del envío */}
          {parsedShipping > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="shipping-payment-source" className="text-sm font-medium flex items-center gap-1.5">
                <Wallet aria-hidden="true" className="size-3.5 text-muted-foreground" />
                Pago del envío
                {originalShipping === 0 && <span className="text-destructive text-xs">*</span>}
              </Label>
              <Select
                value={shippingPaymentSource}
                onValueChange={(value) => {
                  setShippingPaymentSource(value);
                  setPaymentSourceError(null);
                }}
                disabled={isConfirming}
              >
                <SelectTrigger
                  id="shipping-payment-source"
                  className="h-11 w-full"
                  aria-invalid={!!paymentSourceError}
                  aria-describedby={paymentSourceError ? "shipping-payment-source-error" : undefined}
                >
                  <SelectValue placeholder="Selecciona una cuenta o tarjeta" />
                </SelectTrigger>
                <SelectContent>
                  {originalShipping > 0 && (
                    <SelectItem value="stored">
                      {storedShippingName ? `Fuente original (${storedShippingName})` : "Fuente original"}
                    </SelectItem>
                  )}
                  {accounts.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>Cuentas</SelectLabel>
                      {accounts.map((account) => (
                        <SelectItem key={account.id} value={`account:${account.id}`}>
                          <Wallet aria-hidden="true" className="size-3.5 text-muted-foreground" />
                          <span>{account.name}</span>
                          {account.balance !== null && (
                            <span className="ml-auto text-xs text-muted-foreground font-mono">
                              {format(Number(account.balance))}
                            </span>
                          )}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                  {originalShipping === 0 && creditCards.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>Tarjetas de crédito</SelectLabel>
                      {creditCards.map((card) => (
                        <SelectItem key={card.id} value={`card:${card.id}`}>
                          <CreditCard aria-hidden="true" className="size-3.5 text-muted-foreground" />
                          <span>{card.name}{card.last_four ? ` ···· ${card.last_four}` : ""}</span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
              {paymentSourceError && (
                <p id="shipping-payment-source-error" className="text-xs text-destructive" role="alert">
                  {paymentSourceError}
                </p>
              )}
              {accounts.length === 0 && (originalShipping > 0 || creditCards.length === 0) && (
                <p className="text-xs text-destructive" role="alert">
                  No hay cuentas ni tarjetas activas disponibles para registrar el pago.
                </p>
              )}
            </div>
          )}

          {/* Ajuste financiero si el envío cambió */}
          {hasAdjustment && (
            <div className={cn(
              "rounded-xl border p-3.5 space-y-1.5 text-sm",
              shippingDelta > 0
                ? "border-red-200 bg-red-50/60 dark:bg-red-950/20"
                : "border-green-200 bg-green-50/60 dark:bg-green-950/20"
            )}>
              <div className="flex items-center gap-1.5 font-medium text-xs mb-1">
                <AlertTriangle className="size-3.5" />
                Ajuste financiero automático
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Envío original</span>
                <span>{format(originalShipping)}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Envío real</span>
                <span>{format(parsedShipping)}</span>
              </div>
              <Separator />
              <div className={cn(
                "flex justify-between font-semibold",
                shippingDelta > 0 ? "text-red-700" : "text-green-700"
              )}>
                <span>{shippingDelta > 0 ? "Cargo adicional" : "Devolución"}</span>
                <span>{shippingDelta > 0 ? "-" : "+"}{format(Math.abs(shippingDelta))}</span>
              </div>
              <div className="flex justify-between font-bold pt-0.5">
                <span>Nuevo total</span>
                <span>{format(newTotal)}</span>
              </div>
              <p className="text-xs text-muted-foreground pt-0.5">
                Fuente de pago: {paymentSourceName}
              </p>
            </div>
          )}

          {/* Info */}
          <div className="rounded-xl bg-primary/5 border border-primary/10 p-3 text-xs text-muted-foreground leading-relaxed">
            Al confirmar, se acreditarán{" "}
            <span className="font-semibold text-foreground">
              {purchase.items_count} línea{purchase.items_count !== 1 ? "s" : ""} de stock
            </span>{" "}
            al inventario
            {hasAdjustment && (
              <>
                {" "}y se{" "}
                {shippingDelta > 0 ? "debitarán" : "acreditarán"}{" "}
                <span className="font-semibold text-foreground">
                  {format(Math.abs(shippingDelta))}
                </span>{" "}
                {shippingDelta > 0 ? "adicionales" : "de vuelta"} a la cuenta.
              </>
            )}
          </div>
    </ResponsiveModal>
  );
}
