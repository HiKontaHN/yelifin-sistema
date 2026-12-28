"use client";

import { DollarSign, Package, ShoppingCart } from "lucide-react";
import { SummaryStats } from "@/components/shared/summary-stats";
import { useCurrency } from "@/hooks/swr/use-currency";
import type { DashboardData } from "@/hooks/swr/use-dashboard";

type Props = { metrics?: DashboardData["metrics"]; isLoading: boolean; showCosts?: boolean };

export function SecondaryStats({ metrics, isLoading, showCosts = true }: Props) {
  const { format: formatCurrency } = useCurrency();

  return (
    <div className="hidden lg:block">
      <SummaryStats
        ariaLabel="Resumen de ventas e inventario"
        isLoading={isLoading}
        items={[
          {
            label: "Órdenes del período",
            icon: ShoppingCart,
            value: metrics?.sales_count ?? 0,
          },
          {
            label: "Unidades en stock",
            icon: Package,
            value: metrics?.inventory?.total_units ?? 0,
          },
          ...(showCosts ? [{
            label: "Valor inventario",
            icon: DollarSign,
            value: metrics ? formatCurrency(metrics.inventory?.total_value ?? 0) : "—",
          }] : []),
        ]}
      />
    </div>
  );
}
