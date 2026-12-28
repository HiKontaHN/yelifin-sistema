"use client";

import { useEffect, useState } from "react";
import { isCatalogStockEvent, type CatalogStock } from "@/lib/catalog-stock";

export type CatalogStockStatus = "checking" | "live" | "updated" | "offline" | "unavailable";

const FALLBACK_REFRESH_MS = 12_000;
const FALLBACK_IDLE_MS = 60_000;
const FALLBACK_MAX_RETRY_MS = 60_000;
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "focus"] as const;

export function useCatalogStock(catalogId: string, initialStock: CatalogStock, connectRealtime: boolean, enabled: boolean) {
  const [stock, setStock] = useState(initialStock);
  const [status, setStatus] = useState<CatalogStockStatus>("checking");

  useEffect(() => {
    if (!enabled) return;

    const path = `/api/catalog/${catalogId}/stock`;
    let disposed = false;
    let unavailable = false;
    let live = false;
    let socket: WebSocket | null = null;
    let request: AbortController | null = null;
    let canUseFallback = !connectRealtime;
    let lastActivityAt = Date.now();
    let nextRefreshAt = 0;
    let refreshDelay = FALLBACK_REFRESH_MS;
    let refreshTimer: number | undefined;
    let reconnectTimer: number | undefined;
    let socketTimeout: number | undefined;
    let retryDelay = 1000;

    const stopRefreshTimer = () => {
      window.clearTimeout(refreshTimer);
      refreshTimer = undefined;
    };

    const closeAsUnavailable = () => {
      unavailable = true;
      setStock({});
      setStatus("unavailable");
      request?.abort();
      stopRefreshTimer();
      window.clearTimeout(reconnectTimer);
      window.clearTimeout(socketTimeout);
      socket?.close();
    };

    function scheduleRefresh() {
      if (disposed || unavailable || live || !canUseFallback || request || document.visibilityState !== "visible") return;
      const now = Date.now();
      const delay = Math.max(0, nextRefreshAt - now);
      if (now + delay - lastActivityAt >= FALLBACK_IDLE_MS) return;

      if (delay === 0) {
        stopRefreshTimer();
        void refresh();
      } else if (refreshTimer === undefined) {
        refreshTimer = window.setTimeout(() => {
          refreshTimer = undefined;
          scheduleRefresh();
        }, delay);
      }
    }

    async function refresh() {
      const controller = new AbortController();
      request = controller;
      try {
        const response = await fetch(path, { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          closeAsUnavailable();
          return;
        }
        if (!response.ok) throw new Error("No se pudo consultar el inventario");
        const data: unknown = await response.json();
        if (controller.signal.aborted) return;
        if (!isCatalogStockEvent(data) || data.type !== "stock") throw new Error("Inventario inválido");
        refreshDelay = FALLBACK_REFRESH_MS;
        setStock(data.stock);
        setStatus("updated");
      } catch {
        if (!controller.signal.aborted) {
          refreshDelay = Math.min(refreshDelay * 2, FALLBACK_MAX_RETRY_MS);
          setStatus("offline");
        }
      } finally {
        request = null;
        if (!controller.signal.aborted) nextRefreshAt = Date.now() + refreshDelay;
        scheduleRefresh();
      }
    }

    const connect = () => {
      if (disposed || unavailable) return;
      const endpoint = new URL(path, window.location.origin);
      endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
      const connection = new WebSocket(endpoint.href);
      socket = connection;
      socketTimeout = window.setTimeout(() => connection.close(), 8000);

      connection.addEventListener("message", (event) => {
        if (disposed || unavailable || socket !== connection || typeof event.data !== "string") return;
        let data: unknown;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!isCatalogStockEvent(data)) return;
        if (data.type === "unavailable") {
          closeAsUnavailable();
          return;
        }
        if (data.type === "stock") {
          setStock(data.stock);
          setStatus("live");
          live = true;
          retryDelay = 1000;
          refreshDelay = FALLBACK_REFRESH_MS;
          nextRefreshAt = 0;
          stopRefreshTimer();
          request?.abort();
        }
        if (live) {
          window.clearTimeout(socketTimeout);
          socketTimeout = window.setTimeout(() => connection.close(), 55_000);
        }
      });

      connection.addEventListener("error", () => connection.close());
      connection.addEventListener("close", () => {
        if (disposed || unavailable || socket !== connection) return;
        socket = null;
        if (live || !canUseFallback) setStatus("checking");
        live = false;
        canUseFallback = true;
        window.clearTimeout(socketTimeout);
        scheduleRefresh();
        reconnectTimer = window.setTimeout(connect, retryDelay + Math.random() * 300);
        retryDelay = Math.min(retryDelay * 2, 30_000);
      });
    };

    const onActivity = () => {
      if (document.visibilityState !== "visible") return;
      lastActivityAt = Date.now();
      scheduleRefresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") onActivity();
      else stopRefreshTimer();
    };
    const onOnline = () => {
      refreshDelay = FALLBACK_REFRESH_MS;
      nextRefreshAt = 0;
      scheduleRefresh();
    };

    if (connectRealtime) connect();
    else scheduleRefresh();

    ACTIVITY_EVENTS.forEach((event) => window.addEventListener(event, onActivity, { passive: true }));
    window.addEventListener("scroll", onActivity, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);

    return () => {
      disposed = true;
      request?.abort();
      socket?.close();
      stopRefreshTimer();
      window.clearTimeout(reconnectTimer);
      window.clearTimeout(socketTimeout);
      ACTIVITY_EVENTS.forEach((event) => window.removeEventListener(event, onActivity));
      window.removeEventListener("scroll", onActivity, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [catalogId, connectRealtime, enabled]);

  return { stock, status };
}
