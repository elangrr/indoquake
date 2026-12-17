import { EventEmitter } from "node:events";
import Redis from "ioredis";
import {
  capFromEnv,
  createEventLogReader,
  SSE_MAX_CONNECTIONS_DEFAULT,
  SSE_MAX_PER_IP_DEFAULT,
  StreamHub,
  type EventLogReader,
  type LogEntry,
} from "@indoquake/api";
import { EVENT_CHANNEL, SSE_REPLAY_MAX, type EarthquakeEvent } from "@indoquake/shared";
import { getDb } from "./db";
import { getLiveSnapshot, isLiveFallbackEnabled } from "./live-aggregator";
import { getStatus } from "./queries";

type Listener = (payload: string) => void;

const globalForEvents = globalThis as unknown as {
  indoquakeEmitter?: EventEmitter;
  indoquakeSubscriber?: Redis;
  indoquakeStreamHub?: StreamHub;
};

function getEmitter(): EventEmitter {
  if (!globalForEvents.indoquakeEmitter) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
      const subscriber = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
      // A Redis outage must not crash the web process; the stream falls back to polling event_log.
      subscriber.on("error", () => undefined);
      subscriber.subscribe(EVENT_CHANNEL).catch(() => undefined);
      subscriber.on("message", (_channel, message) => {
        emitter.emit("message", message);
      });
      globalForEvents.indoquakeSubscriber = subscriber;
    }
    globalForEvents.indoquakeEmitter = emitter;
  }
  return globalForEvents.indoquakeEmitter;
}

export function subscribeEvents(listener: Listener): () => void {
  const emitter = getEmitter();
  emitter.on("message", listener);
  return () => {
    emitter.off("message", listener);
  };
}

function eventSignature(event: EarthquakeEvent): string {
  return [
    event.magnitude,
    event.depthKm,
    event.regionName,
    event.source,
    event.sourceCount ?? 1,
    event.tsunamiPotential ?? "",
    event.feltText ?? "",
    event.feeds?.join(",") ?? "",
  ].join("|");
}

/**
 * In-memory SSE event_log backed by the live multi-source aggregator when Postgres is absent.
 * Seeds known eventKeys silently on first sync and emits monotonically sequenced `earthquake:new`
 * and `earthquake:updated` frames as live multi-agency snapshots refresh.
 */
function createLiveEventLogReader(): EventLogReader {
  let initialized = false;
  let nextSeq = 0;
  const entries: LogEntry[] = [];
  const signatures = new Map<string, string>();

  async function sync(): Promise<void> {
    try {
      const snapshot = await getLiveSnapshot();
      if (!initialized) {
        for (const event of snapshot.events) {
          signatures.set(event.eventKey, eventSignature(event));
        }
        initialized = true;
        return;
      }

      // Emit oldest-first among newly discovered or updated events.
      const chronological = [...snapshot.events].reverse();
      for (const event of chronological) {
        const sig = eventSignature(event);
        const prev = signatures.get(event.eventKey);
        if (prev === sig) continue;
        signatures.set(event.eventKey, sig);
        const seq = ++nextSeq;
        entries.push({
          seq,
          payload: {
            type: prev === undefined ? "earthquake:new" : "earthquake:updated",
            seq,
            event,
          },
        });
      }

      while (entries.length > SSE_REPLAY_MAX) {
        entries.shift();
      }
      while (signatures.size > 2_000) {
        const oldest = signatures.keys().next().value;
        if (oldest === undefined) break;
        signatures.delete(oldest);
      }
    } catch {
      // Upstream hiccup: next poll retries.
    }
  }

  return {
    async newestId(): Promise<number | null> {
      await sync();
      return nextSeq > 0 ? nextSeq : null;
    },
    async replayWindow(afterId: number) {
      await sync();
      return {
        oldestRetainedId: entries[0]?.seq ?? null,
        missingCount: entries.filter((entry) => entry.seq > afterId).length,
      };
    },
    async after(afterId: number, limit: number = SSE_REPLAY_MAX): Promise<LogEntry[]> {
      await sync();
      return entries.filter((entry) => entry.seq > afterId).slice(0, limit);
    },
  };
}

function createResilientEventLogReader(): EventLogReader {
  const live = createLiveEventLogReader();

  async function withReader<T>(fn: (reader: EventLogReader) => Promise<T>): Promise<T> {
    try {
      const dbReader = createEventLogReader(getDb());
      return await fn(dbReader);
    } catch (error) {
      if (!isLiveFallbackEnabled()) throw error;
      return fn(live);
    }
  }

  return {
    newestId: () => withReader((reader) => reader.newestId()),
    replayWindow: (afterId) => withReader((reader) => reader.replayWindow(afterId)),
    after: (afterId, limit) => withReader((reader) => reader.after(afterId, limit)),
  };
}

/** One hub per web process: caps from SSE_MAX_CONNECTIONS / SSE_MAX_PER_IP. */
export function getStreamHub(): StreamHub {
  if (!globalForEvents.indoquakeStreamHub) {
    globalForEvents.indoquakeStreamHub = new StreamHub({
      log: createResilientEventLogReader(),
      status: getStatus,
      subscribe: (listener) => subscribeEvents(() => listener()),
      maxConnections: capFromEnv(process.env.SSE_MAX_CONNECTIONS, SSE_MAX_CONNECTIONS_DEFAULT),
      maxPerIp: capFromEnv(process.env.SSE_MAX_PER_IP, SSE_MAX_PER_IP_DEFAULT),
    });
  }
  return globalForEvents.indoquakeStreamHub;
}
