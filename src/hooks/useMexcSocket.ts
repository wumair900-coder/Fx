"use client";

import { useEffect, useRef, useState } from "react";
import {
  MEXC_FUTURES_WS,
  nextReconnectDelay,
  parseMexcWsPayload,
  pingMessage,
  subscribeTickersMessage,
  type MexcWsStatus,
  type WsTickerPatch,
} from "@/lib/mexcWs";

export function useMexcSocket() {
  const [status, setStatus] = useState<MexcWsStatus>("connecting");
  const [lastUpdate, setLastUpdate] = useState<string | null>(null);
  const [tickers, setTickers] = useState<Record<string, WsTickerPatch>>({});
  const attemptRef = useRef(0);

  useEffect(() => {
    let closed = false;
    let socket: WebSocket | null = null;
    let pingTimer: number | null = null;
    let reconnectTimer: number | null = null;

    const clearTimers = () => {
      if (pingTimer) window.clearInterval(pingTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      pingTimer = null;
      reconnectTimer = null;
    };

    const connect = () => {
      if (closed) return;
      setStatus(attemptRef.current ? "reconnecting" : "connecting");
      try {
        socket = new WebSocket(MEXC_FUTURES_WS);
      } catch {
        setStatus("fallback");
        reconnectTimer = window.setTimeout(connect, nextReconnectDelay(attemptRef.current++));
        return;
      }
      socket.addEventListener("open", () => {
        attemptRef.current = 0;
        setStatus("live");
        socket?.send(subscribeTickersMessage());
        pingTimer = window.setInterval(() => {
          if (socket?.readyState === WebSocket.OPEN) socket.send(pingMessage());
        }, 15_000);
      });
      socket.addEventListener("message", (event) => {
        const parsed = parseMexcWsPayload(event.data);
        if (!parsed.tickers.length) return;
        setTickers((prev) => {
          const next = { ...prev };
          for (const ticker of parsed.tickers) next[ticker.symbol] = { ...next[ticker.symbol], ...ticker };
          return next;
        });
        setLastUpdate(new Date().toISOString());
      });
      socket.addEventListener("close", () => {
        clearTimers();
        if (closed) return;
        setStatus("fallback");
        reconnectTimer = window.setTimeout(connect, nextReconnectDelay(attemptRef.current++));
      });
      socket.addEventListener("error", () => {
        socket?.close();
      });
    };

    connect();
    return () => {
      closed = true;
      clearTimers();
      socket?.close();
      setStatus("closed");
    };
  }, []);

  return { status, lastUpdate, tickers };
}
