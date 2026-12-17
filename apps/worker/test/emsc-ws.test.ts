import pino from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NormalizedEarthquake } from "@indoquake/bmkg";
import {
  EMSC_WS_INITIAL_RECONNECT_MS,
  EMSC_WS_MAX_RECONNECT_MS,
  startEmscWsListener,
  type WebSocketLike,
} from "../src/emsc-ws";

const silentLogger = pino({ level: "silent" });

class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  closed = false;
  private readonly listeners = new Map<string, ((event: unknown) => void)[]>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: never) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener as (event: unknown) => void);
    this.listeners.set(type, list);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: "open" | "close" | "error", event: unknown = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  emitMessage(data: unknown): void {
    for (const listener of this.listeners.get("message") ?? []) listener({ data });
  }
}

function emscFrame(overrides: {
  action?: string;
  lat?: number;
  lon?: number;
  depth?: number;
  mag?: number;
  region?: string;
} = {}): string {
  const lat = overrides.lat ?? -7.45;
  const lon = overrides.lon ?? 107.25;
  const depth = overrides.depth ?? -14.0; // EMSC commonly sends negative depth
  return JSON.stringify({
    action: overrides.action ?? "create",
    data: {
      id: "20261028_0000042",
      type: "Feature",
      geometry: { type: "Point", coordinates: [lon, lat, depth] },
      properties: {
        unid: "20261028_0000042",
        time: "2026-10-28T11:58:00.0Z",
        lat,
        lon,
        depth: Math.abs(depth),
        mag: overrides.mag ?? 4.9,
        magtype: "mb",
        flynn_region: overrides.region ?? "JAVA, INDONESIA",
      },
    },
  });
}

describe("startEmscWsListener", () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ingests valid Indonesia create/update frames and filters out non-Indonesia, delete, and malformed frames", async () => {
    const received: NormalizedEarthquake[] = [];
    const abort = new AbortController();
    const handle = startEmscWsListener({
      signal: abort.signal,
      logger: silentLogger,
      WebSocketImpl: FakeWebSocket,
      onEvent: async (event) => {
        received.push(event);
      },
    });

    expect(FakeWebSocket.instances).toHaveLength(1);
    const ws = FakeWebSocket.instances[0]!;
    ws.emit("open");

    // Valid Indonesia create frame (string)
    ws.emitMessage(emscFrame({ action: "create", lat: -7.45, lon: 107.25, depth: -14.0, mag: 4.9 }));
    // Valid Indonesia update frame (binary Uint8Array)
    ws.emitMessage(
      new TextEncoder().encode(
        emscFrame({ action: "update", lat: 1.25, lon: 126.4, depth: -35.0, mag: 5.3, region: "MOLUCCA SEA" }),
      ),
    );
    // Outside Indonesia bbox (Japan) -> ignored
    ws.emitMessage(emscFrame({ lat: 35.68, lon: 139.69, region: "NEAR EAST COAST OF HONSHU, JAPAN" }));
    // Delete action -> ignored
    ws.emitMessage(emscFrame({ action: "delete" }));
    // Malformed JSON -> ignored
    ws.emitMessage("{not json");

    await vi.advanceTimersByTimeAsync(0);
    handle.stop();

    expect(received).toHaveLength(2);
    expect(received[0]).toMatchObject({
      feed: "emsc",
      source: "EMSC",
      latitude: -7.45,
      longitude: 107.25,
      depthKm: 14,
      magnitude: 4.9,
      tsunamiPotential: null,
      potentialText: null,
      regionName: "JAVA, INDONESIA",
    });
    expect(received[1]).toMatchObject({
      feed: "emsc",
      source: "EMSC",
      latitude: 1.25,
      longitude: 126.4,
      depthKm: 35,
      magnitude: 5.3,
      tsunamiPotential: null,
      potentialText: null,
    });
  });

  it("reconnects with exponential backoff 5s..120s and resets delay after open", async () => {
    const handle = startEmscWsListener({
      logger: silentLogger,
      WebSocketImpl: FakeWebSocket,
      onEvent: async () => {},
    });

    expect(FakeWebSocket.instances).toHaveLength(1);
    const expectedDelays = [
      EMSC_WS_INITIAL_RECONNECT_MS, // 5 s
      10_000,
      20_000,
      40_000,
      80_000,
      EMSC_WS_MAX_RECONNECT_MS, // 120 s
      EMSC_WS_MAX_RECONNECT_MS, // stays capped at 120 s
    ];

    for (let i = 0; i < expectedDelays.length; i += 1) {
      const current = FakeWebSocket.instances[i]!;
      current.emit("close");
      await vi.advanceTimersByTimeAsync(expectedDelays[i]! - 1);
      expect(FakeWebSocket.instances).toHaveLength(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeWebSocket.instances).toHaveLength(i + 2);
    }

    // Successful open resets backoff back to 5 s
    const recovered = FakeWebSocket.instances.at(-1)!;
    recovered.emit("open");
    recovered.emit("close");
    const countBefore = FakeWebSocket.instances.length;
    await vi.advanceTimersByTimeAsync(EMSC_WS_INITIAL_RECONNECT_MS);
    expect(FakeWebSocket.instances).toHaveLength(countBefore + 1);

    handle.stop();
  });

  it("shuts down cleanly on AbortSignal and stops reconnecting", async () => {
    const abort = new AbortController();
    startEmscWsListener({
      signal: abort.signal,
      logger: silentLogger,
      WebSocketImpl: FakeWebSocket,
      onEvent: async () => {},
    });

    const ws = FakeWebSocket.instances[0]!;
    abort.abort();
    expect(ws.closed).toBe(true);

    // Even if close fires after abort, no reconnect is scheduled
    ws.emit("close");
    await vi.advanceTimersByTimeAsync(EMSC_WS_MAX_RECONNECT_MS);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("gracefully falls back to a no-op when WebSocket is unavailable", () => {
    const handle = startEmscWsListener({
      logger: silentLogger,
      WebSocketImpl: null,
      onEvent: async () => {},
    });
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(() => handle.stop()).not.toThrow();
  });
});
