import type { ReactNode } from "react";
import { FeatureGate } from "@/components/shared/feature-gate";

export default function PendingPurchasesLayout({ children }: { children: ReactNode }) {
  return <FeatureGate feature="inventory.incoming">{children}</FeatureGate>;
}
