"use client";

import { ArrowDownRight, ArrowUpRight, DollarSign, TrendingUp, Users, Wallet } from "lucide-react";
import { SummaryStats } from "@/components/shared/summary-stats";
import { useCurrency } from "@/hooks/swr/use-currency";
import type { DashboardData } from "@/hooks/swr/use-dashboard";

function ChangeIndicator({ value }: { value: number | null }) {
  if (value === null) return "sin datos anteriores";

  const isUp = value >= 0;
  const Icon = isUp ? ArrowUpRight : ArrowDownRight;

  return (
    <span className={`inline-flex items-center gap-0.5 font-medium ${isUp ? "text-green-600 dark:text-green-400" : "text-destructive"}`}>
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span className="sr-only">{isUp ? "Aumento de " : "Disminución de "}</span>
      {Math.abs(value).toFixed(1)}% vs anterior
    </span>
  );
}

type Props = { metrics?: DashboardData["metrics"]; isLoading: boolean; showProfit?: boolean };

export function MetricsGrid({ metrics, isLoading, showProfit = true }: Props) {
  const { format: formatCurrency } = useCurrency();

  return (
    <SummaryStats
      ariaLabel="Resumen del negocio"
      isLoading={isLoading}
      items={[
        {
          label: "Ingresos",
          icon: DollarSign,
          value: metrics ? formatCurrency(metrics.revenue ?? 0) : "—",
          detail: !isLoading && <ChangeIndicator value={metrics?.revenue_change ?? null} />,
        },
        ...(showProfit ? [{
          label: "Ganancia neta",
          icon: TrendingUp,
          value: metrics ? formatCurrency(metrics.profit ?? 0) : "—",
          valueClassName: "text-green-600 dark:text-green-400",
          detail: !isLoading && <ChangeIndicator value={metrics?.profit_change ?? null} />,
        }] : []),
        {
          label: "Clientes",
          icon: Users,
          value: metrics ? metrics.customers_total ?? 0 : "—",
          detail: !isLoading && metrics && `+${metrics.customers_new ?? 0} nuevos`,
        },
        {
          label: "Balance",
          icon: Wallet,
          value: metrics ? formatCurrency(metrics.balance ?? 0) : "—",
          detail: !isLoading && "todas las cuentas",
        },
      ]}
    />
  );
}
