import { randomUUID } from "node:crypto";
import type { Prisma, StarlineDevice } from "@prisma/client";
import { db } from "./db";
import { sqliteWrite } from "./sqlite-write";
import { StarlineAdapter, StarlineError, starlineCredentials, type StarlineFailure, type StarlineReading } from "./starline-api";

const STATE_KEY = "starline.sync";
const BUDGET_KEY = "starline.budget";
const POLL = 5 * 60_000;
const LEASE = POLL;
const DAY_BUDGET = 750;

type Store = Pick<Prisma.TransactionClient, "setting">;
export type StarlineHealth = {
  status: "NOT_RUN" | "OK" | "ERROR";
  lastSuccess?: string;
  lastAttempt?: string;
  error?: StarlineFailure;
  nextAt?: string;
  lease?: string;
  leaseUntil?: string;
  accountId?: string;
  count?: number;
};

async function setting<T>(store: Store, key: string, initial: T): Promise<T> {
  const row = await store.setting.findUnique({ where: { key } });
  return row ? JSON.parse(row.value) as T : initial;
}
const health = (store: Store) => setting<StarlineHealth>(store, STATE_KEY, { status: "NOT_RUN" });
const set = (store: Store, key: string, data: object) => {
  const value = JSON.stringify(data);
  return store.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
};

export async function starlineHealth() {
  const [sync, worker] = await Promise.all([health(db), setting(db, "starline.worker", { at: 0, enabled: false })]);
  const { status, lastSuccess, lastAttempt, error, count, nextAt } = sync;
  const workerState = !worker.at ? "NOT_SEEN" : Date.now() - worker.at > 90_000 ? "STALE" : worker.enabled ? "POLLING" : "PAUSED";
  return { status, lastSuccess, lastAttempt, error, count, nextAt, workerState };
}

export async function publishStarlineWorker(enabled: boolean) {
  await set(db, "starline.worker", { at: Date.now(), enabled });
}

export async function starlineAccountId() {
  return (await health(db)).accountId;
}

async function pauseStarline(retryAt?: Date) {
  await sqliteWrite(async (tx) => {
    const pause = await setting(tx, "starline.pause", { until: 0 });
    await set(tx, "starline.pause", { until: Math.max(pause.until, Date.now() + 15 * 60_000, +(retryAt ?? 0)) });
  });
}

async function pauseStarlineAuth() {
  await sqliteWrite((tx) => set(tx, "starline.auth-pause", { until: Date.now() + 10 * 60_000 }));
}

async function spendStarlineRequest(now = new Date()) {
  await sqliteWrite(async (tx) => {
    const pause = await setting(tx, "starline.pause", { until: 0 });
    if (pause.until > +now) throw new StarlineError("LIMIT", new Date(pause.until));
    const authPause = await setting(tx, "starline.auth-pause", { until: 0 });
    if (authPause.until > +now) throw new StarlineError("INTERACTION", new Date(authPause.until));
    const day = now.toISOString().slice(0, 10);
    const prior = await setting(tx, BUDGET_KEY, { day, count: 0 });
    const count = prior.day === day ? prior.count : 0;
    if (count >= DAY_BUDGET) {
      const tomorrow = new Date(day + "T00:00:00Z");
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      throw new StarlineError("LIMIT", tomorrow);
    }
    await set(tx, BUDGET_KEY, { day, count: count + 1 });
  });
}

let adapter: StarlineAdapter | undefined;
export function configuredStarline() {
  const credentials = starlineCredentials();
  if (!credentials) return null;
  adapter ??= new StarlineAdapter(credentials, {
    beforeRequest: () => spendStarlineRequest(), onLimit: pauseStarline, onInteraction: pauseStarlineAuth,
  });
  return adapter;
}

type ReadAdapter = Pick<StarlineAdapter, "list" | "detail">;
type Previous = Pick<StarlineDevice, "fixAt" | "lat" | "lng" | "telemetryAt" | "activityAt">;

function measurements(device: StarlineReading, prior?: Previous): Prisma.StarlineDeviceUpdateInput {
  const point = device.position;
  const newer = point && (!prior?.fixAt || point.fixAt > prior.fixAt);
  const same = point && prior?.fixAt && +point.fixAt === +prior.fixAt &&
    Math.abs(point.lat - (prior.lat ?? 1000)) < 0.000002 && Math.abs(point.lng - (prior.lng ?? 1000)) < 0.000002;
  const activityAt = device.activityAt && (!prior?.activityAt || device.activityAt >= prior.activityAt)
    ? device.activityAt : undefined;
  const power = device.telemetryAt && (device.voltageV !== null || device.trackerPercent !== null) &&
    (!prior?.telemetryAt || device.telemetryAt >= prior.telemetryAt);
  return {
    activityAt,
    ...(newer && point ? { lat: point.lat, lng: point.lng, fixAt: point.fixAt } : {}),
    ...(newer || same ? {
      speedKmh: point!.speedKmh ?? (newer ? null : undefined),
      accuracyM: point!.accuracyM ?? (newer ? null : undefined),
    } : {}),
    ...(power ? { voltageV: device.voltageV, trackerPercent: device.trackerPercent, telemetryAt: device.telemetryAt } : {}),
  };
}

function errorCode(error: unknown): StarlineFailure {
  return error instanceof StarlineError ? error.code : "FORMAT";
}

function retryDate(error: unknown, now: Date) {
  const code = errorCode(error);
  const delay = code === "LIMIT" ? 15 * 60_000
    : code === "ACCESS" || code === "INTERACTION" || code === "ACCOUNT" ? 60 * 60_000 : POLL;
  return new Date(Math.max(+now + delay, error instanceof StarlineError ? +(error.retryAt ?? now) : +now)).toISOString();
}

export async function syncStarline(source: ReadAdapter | null = configuredStarline(), now = new Date()): Promise<"off" | "waiting" | "ok" | "error"> {
  if (!source) return "off";
  const lease = randomUUID();
  const prior = await sqliteWrite(async (tx) => {
    const state = await health(tx);
    if ((state.leaseUntil && +new Date(state.leaseUntil) > +now) || (state.nextAt && +new Date(state.nextAt) > +now)) return null;
    await set(tx, STATE_KEY, { ...state, lease, leaseUntil: new Date(+now + LEASE), lastAttempt: now, nextAt: new Date(+now + POLL) });
    return state;
  });
  if (!prior) return "waiting";

  try {
    const { accountId, devices } = await source.list();
    if (prior.accountId && prior.accountId !== accountId) throw new StarlineError("ACCOUNT");
    const visible = new Set(devices.map((device) => device.externalId));
    // At most one detailed read per cycle. The inventory list and earlier confirmed telemetry
    // are still useful if a single device does not allow access to detailed data.
    const candidate = await db.starlineDevice.findFirst({
      where: { bikeId: { not: null }, externalId: { in: [...visible] } },
      orderBy: [{ detailCheckedAt: "asc" }, { id: "asc" }], select: { externalId: true },
    });
    let detailed: StarlineReading | undefined;
    let rateError: StarlineError | undefined;
    if (candidate) try {
      detailed = (await source.detail(candidate.externalId, accountId)).device;
    } catch (error) {
      if (error instanceof StarlineError && error.code === "LIMIT") rateError = error;
      if (error instanceof StarlineError && error.code === "ACCOUNT") throw error;
    }

    return await sqliteWrite(async (tx) => {
      if ((await health(tx)).lease !== lease) return "waiting";
      const stored = await tx.starlineDevice.findMany();
      const byId = new Map(stored.map((device) => [device.externalId, device]));
      for (const device of devices) {
        const previous = byId.get(device.externalId);
        const snapshot = {
          alias: device.alias ?? previous?.alias ?? null, typeCode: device.typeCode ?? previous?.typeCode ?? null,
          connection: device.connection, lastSeenAt: now, missingSince: null,
        };
        if (previous) await tx.starlineDevice.update({ where: { id: previous.id }, data: { ...snapshot, ...measurements(device, previous) } });
        else {
          const point = device.position;
          await tx.starlineDevice.create({ data: {
            externalId: device.externalId, ...snapshot, activityAt: device.activityAt,
            lat: point?.lat, lng: point?.lng, fixAt: point?.fixAt, speedKmh: point?.speedKmh, accuracyM: point?.accuracyM,
            voltageV: device.voltageV, trackerPercent: device.trackerPercent,
            telemetryAt: device.voltageV !== null || device.trackerPercent !== null ? device.telemetryAt : null,
          } });
        }
      }
      const missing = stored.filter((device) => !visible.has(device.externalId) && !device.missingSince).map((device) => device.id);
      if (missing.length) await tx.starlineDevice.updateMany({ where: { id: { in: missing } }, data: { missingSince: now } });
      if (candidate) {
        const current = detailed ? await tx.starlineDevice.findUnique({ where: { externalId: candidate.externalId } }) : null;
        await tx.starlineDevice.update({ where: { externalId: candidate.externalId }, data: {
          detailCheckedAt: now, ...(detailed && current ? measurements(detailed, current) : {}),
        } });
      }
      await set(tx, STATE_KEY, {
        status: "OK", error: rateError?.code, count: devices.length, accountId, lastSuccess: now,
        lastAttempt: now, nextAt: rateError ? retryDate(rateError, now) : new Date(+now + POLL),
      });
      return "ok";
    });
  } catch (error) {
    await sqliteWrite(async (tx) => {
      if ((await health(tx)).lease !== lease) return;
      await set(tx, STATE_KEY, { ...prior, status: "ERROR", error: errorCode(error), lastAttempt: now, nextAt: retryDate(error, now) });
    });
    return "error";
  }
}
