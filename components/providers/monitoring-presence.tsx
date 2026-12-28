"use client";

import { useEffect } from "react";

const HEARTBEAT_MS = 90_000;
const HEARTBEAT_KEY = "hikonta-monitoring-last-pulse";
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "focus"] as const;

export function MonitoringPresence() {
  useEffect(() => {
    let nextHeartbeatAt = 0;

    const reportActivity = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now < nextHeartbeatAt) return;

      nextHeartbeatAt = now + HEARTBEAT_MS;
      try {
        const lastHeartbeatAt = Number(localStorage.getItem(HEARTBEAT_KEY));
        if (lastHeartbeatAt > 0 && lastHeartbeatAt <= now && now - lastHeartbeatAt < HEARTBEAT_MS) {
          nextHeartbeatAt = lastHeartbeatAt + HEARTBEAT_MS;
          return;
        }
        localStorage.setItem(HEARTBEAT_KEY, String(now));
      } catch {
        // Si el almacenamiento está bloqueado, cada pestaña limita sus pulsos.
      }

      void fetch("/api/monitoring/presence", {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idleMs: 0 }),
      }).catch(() => undefined);
    };

    reportActivity();
    ACTIVITY_EVENTS.forEach((event) => window.addEventListener(event, reportActivity, { passive: true }));
    window.addEventListener("scroll", reportActivity, { capture: true, passive: true });

    return () => {
      ACTIVITY_EVENTS.forEach((event) => window.removeEventListener(event, reportActivity));
      window.removeEventListener("scroll", reportActivity, true);
    };
  }, []);

  return null;
}
