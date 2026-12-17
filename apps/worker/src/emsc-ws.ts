import type { Logger } from "pino";
import { parseEmscWsMessage, type NormalizedEarthquake } from "@indoquake/bmkg";
import { EMSC_WS_URL } from "@indoquake/shared";

export const EMSC_WS_INITIAL_RECONNECT_MS = 5_000;
export const EMSC_WS_MAX_RECONNECT_MS = 120_000;

export interface WebSocketLike {
  addEventListener(type: "open" | "close" | "error", listener: (event: unknown) => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketConstructor = new (url: string) => WebSocketLike;

export interface EmscWsOptions {
  url?: string;
  signal?: AbortSignal;
  logger: Logger;
  onEvent: (event: NormalizedEarthquake) => Promise<void>;
  /** Injectable WebSocket constructor for tests; defaults to globalThis.WebSocket when available. */
  WebSocketImpl?: WebSocketConstructor | null;
  initialReconnectMs?: number;
  maxReconnectMs?: number;
}

export interface EmscWsHandle {
  stop: () => void;
}

const textDecoder = new TextDecoder();

/** Extracts a UTF-8 text payload from a WebSocket message data value. */
export function extractWsPayloadText(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return textDecoder.decode(data);
  if (ArrayBuffer.isView(data)) {
    return textDecoder.decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return null;
}

/**
 * Parses one EMSC SeismicPortal WebSocket frame through `parseEmscWsMessage` (strict Indonesia
 * bounding box filter + secondary-agency tsunami safety) and forwards matching events to `onEvent`.
 */
export async function handleEmscWsMessage(
  data: unknown,
  onEvent: (event: NormalizedEarthquake) => Promise<void>,
  logger: Logger,
): Promise<NormalizedEarthquake | null> {
  const raw = extractWsPayloadText(data);
  if (raw === null) return null;
  const event = parseEmscWsMessage(raw);
  if (!event) return null;
  try {
    await onEvent(event);
  } catch (error) {
    logger.warn(
      { key: event.eventKey, err: error instanceof Error ? error.message : String(error) },
      "emsc_ws_event_failed",
    );
  }
  return event;
}

function resolveDefaultWebSocket(): WebSocketConstructor | null {
  const candidate = (globalThis as { WebSocket?: unknown }).WebSocket;
  return typeof candidate === "function" ? (candidate as WebSocketConstructor) : null;
}

/**
 * Lightweight resilient WebSocket push listener for EMSC SeismicPortal (`wss://www.seismicportal.eu/standing_order/websocket`).
 * - Uses Node 22+ built-in `WebSocket` when available, gracefully no-oping otherwise.
 * - Reconnects with exponential backoff (5 s .. 120 s) on disconnect or connection error.
 * - Shuts down cleanly via `AbortSignal` or the returned `stop()` handle.
 */
export function startEmscWsListener(options: EmscWsOptions): EmscWsHandle {
  const { logger, onEvent, signal } = options;
  const url = options.url ?? EMSC_WS_URL;
  const initialReconnectMs = options.initialReconnectMs ?? EMSC_WS_INITIAL_RECONNECT_MS;
  const maxReconnectMs = options.maxReconnectMs ?? EMSC_WS_MAX_RECONNECT_MS;
  const WsCtor =
    options.WebSocketImpl !== undefined ? options.WebSocketImpl : resolveDefaultWebSocket();

  if (!WsCtor) {
    logger.info("emsc_ws_unavailable");
    return { stop: () => {} };
  }
  if (signal?.aborted) {
    return { stop: () => {} };
  }

  let stopped = false;
  let socket: WebSocketLike | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelayMs = initialReconnectMs;

  const scheduleReconnect = () => {
    if (stopped || signal?.aborted || reconnectTimer !== null) return;
    const delay = reconnectDelayMs;
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, maxReconnectMs);
    logger.info({ url, delayMs: delay }, "emsc_ws_reconnect_scheduled");
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  const connect = () => {
    if (stopped || signal?.aborted) return;
    let ws: WebSocketLike;
    try {
      ws = new WsCtor(url);
    } catch (error) {
      logger.warn(
        { url, err: error instanceof Error ? error.message : String(error) },
        "emsc_ws_connect_failed",
      );
      scheduleReconnect();
      return;
    }
    socket = ws;

    ws.addEventListener("open", () => {
      if (stopped || socket !== ws) return;
      reconnectDelayMs = initialReconnectMs;
      logger.info({ url }, "emsc_ws_connected");
    });

    ws.addEventListener("message", (event) => {
      if (stopped || socket !== ws) return;
      void handleEmscWsMessage(event.data, onEvent, logger);
    });

    ws.addEventListener("error", () => {
      if (stopped || socket !== ws) return;
      logger.warn({ url }, "emsc_ws_error");
    });

    ws.addEventListener("close", () => {
      if (socket === ws) socket = null;
      if (stopped || signal?.aborted) return;
      scheduleReconnect();
    });
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    signal?.removeEventListener("abort", stop);
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    const active = socket;
    socket = null;
    if (active) {
      try {
        active.close(1000, "shutdown");
      } catch {
        // Ignore close errors during shutdown
      }
    }
  };

  signal?.addEventListener("abort", stop, { once: true });
  connect();

  return { stop };
}
