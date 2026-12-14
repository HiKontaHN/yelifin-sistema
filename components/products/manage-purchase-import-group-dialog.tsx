"use client";

import { useState } from "react";
import { Boxes, PackageCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ResponsiveModal } from "@/components/shared/responsive-modal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Account } from "@/hooks/swr/use-accounts";
import type { CreditCard } from "@/hooks/swr/use-credit-cards";
import { useCurrency } from "@/hooks/swr/use-currency";
import { type PurchaseWithItems, useManagePurchaseImportGroup } from "@/hooks/swr/use-purchases";
import { formatCalendarDate } from "@/lib/date-utils";

type Props = {
  batchId: string;
  purchases: PurchaseWithItems[];
  accounts: Account[];
  creditCards: CreditCard[];
  canConfirm: boolean;
  canDelete: boolean;
  onClose: () => void;
  onSuccess: () => void;
};

function purchaseLabel(purchase: PurchaseWithItems) {
  return purchase.items.map((item) => [item.product_name, item.variant_name].filter(Boolean).join(" · ")).join(", ");
}

export function ManagePurchaseImportGroupDialog({
  batchId, purchases, accounts, creditCards, canConfirm, canDelete, onClose, onSuccess,
}: Props) {
  const { format, symbol } = useCurrency();
  const { manageImportGroup, isWorking } = useManagePurchaseImportGroup();
  const [tab, setTab] = useState<"confirm" | "delete">(canConfirm ? "confirm" : "delete");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [shipping, setShipping] = useState<Record<number, string>>({});
  const [payment, setPayment] = useState("");
  const [error, setError] = useState("");
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const isConfirming = tab === "confirm";
  const applicable = isConfirming ? purchases.filter((purchase) => Number(purchase.shipping ?? 0) === 0) : purchases;
  const selectedRows = applicable.filter((purchase) => selected.has(purchase.id));
  const allSelected = applicable.length > 0 && selectedRows.length === applicable.length;
  const totalShipping = selectedRows.reduce((sum, purchase) => sum + Math.round(Number(shipping[purchase.id] ?? 0) * 100), 0) / 100;

  const toggleRow = (id: number, checked: boolean) => {
    setError("");
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const submit = async () => {
    if (selectedRows.length === 0 || isWorking) return;
    setError("");
    const rows = selectedRows.map(({ id }) => isConfirming
      ? { id: Number(id), shipping: Number(shipping[id] ?? 0) }
      : { id: Number(id) });
    if (isConfirming && (!Number.isFinite(totalShipping) || rows.some((row) => (
      row.shipping !== undefined && (row.shipping < 0 || Math.abs(row.shipping * 100 - Math.round(row.shipping * 100)) > 0.001)
    )))) {
      setError("Ingresá un envío válido, con hasta dos decimales, en cada fila seleccionada.");
      return;
    }
    if (isConfirming && totalShipping > 0 && !payment) {
      setError("Elegí la cuenta o tarjeta que pagó el envío.");
      return;
    }
    const [source, sourceId] = payment.split(":");
    try {
      await manageImportGroup(batchId, {
        action: tab,
        rows,
        ...(isConfirming && totalShipping > 0 && source === "account" ? { shipping_account_id: Number(sourceId) } : {}),
        ...(isConfirming && totalShipping > 0 && source === "card" ? { shipping_credit_card_id: Number(sourceId) } : {}),
      });
      toast.success(isConfirming ? "Llegada del lote registrada" : "Compras eliminadas y pagos revertidos");
      onSuccess();
      onClose();
    } catch (err) {
      setShowDeleteConfirmation(false);
      setError(err instanceof Error ? err.message : "No se pudo administrar el lote.");
    }
  };

  return (
    <>
      <ResponsiveModal
        open
        onOpenChange={(open) => { if (!open && !isWorking) onClose(); }}
        dragToClose={!isWorking}
        title="Administrar lote"
        subtitle={`Importación #${batchId.slice(0, 8).toUpperCase()} · ${purchases.length} pendiente${purchases.length !== 1 ? "s" : ""}`}
        icon={Boxes}
        width="2xl"
        height="tall"
        footer={
          <>
            <Button type="button" variant="outline" className="flex-1" disabled={isWorking} onClick={onClose}>Cerrar</Button>
            <Button
              type="button"
              className="flex-1"
              variant={isConfirming ? "default" : "destructive"}
              disabled={isWorking || selectedRows.length === 0}
              onClick={() => isConfirming ? void submit() : setShowDeleteConfirmation(true)}
            >
              {isWorking ? <Spinner aria-hidden="true" /> : isConfirming ? <PackageCheck aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
              {isConfirming ? "Confirmar llegada" : "Eliminar"}{selectedRows.length > 0 ? ` (${selectedRows.length})` : ""}
            </Button>
          </>
        }
      >
        <Tabs value={tab} onValueChange={(value) => {
          setTab(value === "delete" ? "delete" : "confirm");
          setSelected(new Set());
          setError("");
        }}>
          <TabsList aria-label="Acciones del lote">
            <TabsTrigger value="delete" disabled={!canDelete || isWorking}>Eliminar</TabsTrigger>
            <TabsTrigger value="confirm" disabled={!canConfirm || isWorking}>Confirmar llegada</TabsTrigger>
          </TabsList>

          <TabsContent value={tab} className="space-y-3">
            {!isConfirming && (
              <p className="text-sm text-muted-foreground">Al eliminar las compras seleccionadas se revierten sus cargos de cuenta o tarjeta.</p>
            )}
            {purchases.length > 0 ? (
              <div className="rounded-lg border">
                <label className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2 text-sm font-medium">
                  <Checkbox
                    checked={allSelected ? true : selectedRows.length > 0 ? "indeterminate" : false}
                    disabled={isWorking || applicable.length === 0}
                    onCheckedChange={(checked) => {
                      setSelected(checked === true ? new Set(applicable.map((purchase) => purchase.id)) : new Set());
                      setError("");
                    }}
                  />
                  Seleccionar todas
                </label>
                <ul className="divide-y">
                  {purchases.map((purchase) => {
                    const label = purchaseLabel(purchase);
                    const hasShipping = isConfirming && Number(purchase.shipping ?? 0) > 0;
                    const checked = !hasShipping && selected.has(purchase.id);
                    const units = purchase.items.reduce((sum, item) => sum + Number(item.quantity), 0);
                    return (
                      <li key={purchase.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                        <Checkbox
                          aria-label={`Seleccionar ${label}, compra ${purchase.id}`}
                          checked={checked}
                          disabled={isWorking || hasShipping}
                          onCheckedChange={(next) => toggleRow(purchase.id, next === true)}
                        />
                        <div className="min-w-36 flex-1">
                          <p className="text-sm font-medium">{label}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatCalendarDate(purchase.purchase_date, { day: "numeric", month: "short", year: "numeric" })}
                            {" · "}{units.toLocaleString("es-HN")} {units === 1 ? "unidad" : "unidades"}
                          </p>
                          {hasShipping && <p className="text-xs text-amber-800 dark:text-amber-300">Confirmá esta compra por separado porque ya tiene envío.</p>}
                        </div>
                        {isConfirming && !hasShipping && (
                          <label className="flex w-32 shrink-0 items-center gap-2 text-xs text-muted-foreground">
                            <span>Envío {symbol}</span>
                            <Input
                              aria-label={`Envío de ${label}, compra ${purchase.id}`}
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              value={shipping[purchase.id] ?? ""}
                              disabled={!checked || isWorking}
                              className="min-w-0"
                              onChange={(event) => {
                                const value = event.target.value;
                                setShipping((current) => ({ ...current, [purchase.id]: value }));
                                setError("");
                              }}
                            />
                          </label>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : <p className="text-sm text-muted-foreground">Este lote ya no tiene compras pendientes.</p>}

            {isConfirming && (
              <div className="space-y-3">
                <div className="flex justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm font-medium">
                  <span>Total de envío seleccionado</span>
                  <span className="tabular-nums">{format(Number.isFinite(totalShipping) ? totalShipping : 0)}</span>
                </div>
                {totalShipping > 0 && (
                  <div className="space-y-2">
                    <Label htmlFor="import-group-shipping-payment">Cuenta o tarjeta para el envío</Label>
                    <Select value={payment} onValueChange={(value) => { setPayment(value); setError(""); }} disabled={isWorking}>
                      <SelectTrigger id="import-group-shipping-payment" className="w-full">
                        <SelectValue placeholder="Seleccioná el medio de pago" />
                      </SelectTrigger>
                      <SelectContent>
                        {accounts.length > 0 && (
                          <SelectGroup>
                            <SelectLabel>Cuentas</SelectLabel>
                            {accounts.map((account) => (
                              <SelectItem key={account.id} value={`account:${account.id}`}>{account.name}</SelectItem>
                            ))}
                          </SelectGroup>
                        )}
                        {creditCards.length > 0 && (
                          <SelectGroup>
                            <SelectLabel>Tarjetas de crédito</SelectLabel>
                            {creditCards.map((card) => (
                              <SelectItem key={card.id} value={`card:${card.id}`}>{card.name}{card.last_four ? ` ···· ${card.last_four}` : ""}</SelectItem>
                            ))}
                          </SelectGroup>
                        )}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">Se registrará un solo cargo por este total. El envío de cada fila se reparte entre sus unidades.</p>
                  </div>
                )}
              </div>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </TabsContent>
        </Tabs>
      </ResponsiveModal>
      <ConfirmDialog
        open={showDeleteConfirmation}
        onOpenChange={setShowDeleteConfirmation}
        onConfirm={submit}
        isLoading={isWorking}
        title={`¿Eliminar ${selectedRows.length} ${selectedRows.length === 1 ? "compra" : "compras"} del lote?`}
        description="Se revertirán los cargos de las compras seleccionadas."
        confirmLabel="Eliminar compras"
        variant="danger"
      />
    </>
  );
}
