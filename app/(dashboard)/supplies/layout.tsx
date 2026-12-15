"use client";
import { ModuleGuard } from "@/components/shared/module-guard";
import { FeatureGate } from "@/components/shared/feature-gate";

export default function SuppliesLayout({ children }: { children: React.ReactNode }) {
  return (
    <ModuleGuard module="INVENTORY" subitem="SUPPLIES">
      <FeatureGate feature="inventory.supplies">{children}</FeatureGate>
    </ModuleGuard>
  );
}
