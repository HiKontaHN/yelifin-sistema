"use client";
import { ModuleGuard } from "@/components/shared/module-guard";
import { FeatureGate } from "@/components/shared/feature-gate";

export default function EventsLayout({ children }: { children: React.ReactNode }) {
  return (
    <ModuleGuard module="EVENTS">
      <FeatureGate feature="events.manage">{children}</FeatureGate>
    </ModuleGuard>
  );
}
