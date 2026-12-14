"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

const HEARTBEAT_MS = 90_000;
const LEADER_TTL_MS = 120_000;
const ACTIVE_WINDOW_MS = 5 * 60_000;
const LEADER_KEY = "hikonta-monitoring-leader";

type Leader = { id: string; expiresAt: number };

function readLeader(): Leader | null {
  try {
    const value = JSON.parse(localStorage.getItem(LEADER_KEY) ?? "null") as Leader | null;
    return value && typeof value.id === "string" && typeof value.expiresAt === "number" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Presencia aproximada para el panel de monitoreo. Coordina pestañas con
 * localStorage y solo emite desde una pestaña visible; nunca manda el evento
 * concreto, teclas, formularios ni contenido del usuario.
 */
export function MonitoringPresence() {
  const pathname = usePathname();
  const tabId = useRef(globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2));
  const lastInteraction = useRef(Date.now());
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    const markActive = () => { lastInteraction.current = Date.now(); };
    const events: Array<keyof WindowEventMap> = ["pointerdown", "keydown", "scroll", "focus"];
    events.forEach((event) => window.addEventListener(event, markActive, { passive: true }));

    const claimLeadership = () => {
      if (document.visibilityState !== "visible") return false;
      const now = Date.now();
      const leader = readLeader();
      if (leader && leader.id !== tabId.current && leader.expiresAt > now) return false;
      try {
        localStorage.setItem(LEADER_KEY, JSON.stringify({ id: tabId.current, expiresAt: now + LEADER_TTL_MS }));
      } catch {
        // En modo privado la coordinación puede no estar disponible. El
        // servidor deduplica por usuario, así que sigue siendo seguro enviar.
      }
      return true;
    };

    const send = () => {
      if (!claimLeadership()) return;
      const idleMs = Math.max(0, Date.now() - lastInteraction.current);
      void fetch("/api/monitoring/presence", {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          active: idleMs < ACTIVE_WINDOW_MS,
          idleMs,
          screen: pathRef.current,
        }),
      }).catch(() => undefined);
    };

    send();
    const timer = window.setInterval(send, HEARTBEAT_MS);
    const onVisibility = () => { if (document.visibilityState === "visible") send(); };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      events.forEach((event) => window.removeEventListener(event, markActive));
      const leader = readLeader();
      if (leader?.id === tabId.current) localStorage.removeItem(LEADER_KEY);
    };
  }, []);

  return null;
}
