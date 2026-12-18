import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { databaseCommand, isolatedEnvironment } from "./local-runtime";
import { db } from "../src/lib/db";
import { addDays, startOfDay } from "../src/lib/dates";
import { importRental, returnBike } from "../src/lib/billing";
import { normalizeStarlinePosition, StarlineAdapter, StarlineError, starlineCredentials, type StarlineReading } from "../src/lib/starline-api";
import { applyStarlineChoices } from "../src/lib/starline-fleet";
import { starlineHealth, syncStarline } from "../src/lib/starline-sync";

const scratch = mkdtempSync(join(tmpdir(), "veliberi-starline-"));
const env = isolatedEnvironment(join(scratch, "fleet.db"));
const origin = new Date("2026-03-05T12:15:00+03:00");
const step = (minutes: number) => new Date(+origin + minutes * 60_000);
const actor = { uid: 51, name: "Оператор стенда" };
const fixtureIds = ["910000001", "910000002", "910000003"];
const accountId = "5100001";
const secret = "local-fixture-value";

before(() => {
  Object.assign(process.env, env);
  databaseCommand(env, "migrate");
});
after(async () => {
  await db.$disconnect();
  rmSync(scratch, { recursive: true, force: true });
});

const response = (data: object, init?: ResponseInit) => Response.json(data, init);
const auth = () => response({ user_id: accountId, code: 200 }, { headers: { "set-cookie": "slnet=synthetic-cookie; HttpOnly; Secure" } });
const vendorDevice = { device_id: fixtureIds[0], alias: "Синтетический № 1", type: 139, status: 1,
  ts_activity: +origin / 1000, position: { x: 55.631, y: 37.502, ts: +origin / 1000, s: 0 } };

test("порядок осей закреплён по endpoint, ноль скорости допустим, пустая пара координат отклоняется", () => {
  for (const source of ["user-info", "device-list", "position-v1", "data-v3"] as const) {
    const gps = normalizeStarlinePosition({
      x: source === "data-v3" ? "37.502" : "55.631", y: source === "data-v3" ? "55.631" : "37.502", ts: +origin / 1000, s: "0",
    }, source);
    assert.deepEqual(gps, { lat: 55.631, lng: 37.502, fixAt: origin, speedKmh: 0, accuracyM: null });
  }
  assert.equal(normalizeStarlinePosition({ x: 0, y: 0, ts: +origin / 1000 }, "user-info"), null);
  assert.equal(normalizeStarlinePosition({ x: 99, y: 37, ts: +origin / 1000 }, "user-info"), null);
  assert.equal(normalizeStarlinePosition({ x: 55, y: 37 }, "user-info"), null);
});

test("адаптер использует только допустимые операции и один раз восстанавливает недействующую сессию", async () => {
  const calls: string[] = [];
  let listed = 0;
  let charged = 0;
  const adapter = new StarlineAdapter({ userToken: secret }, {
    now: () => +origin,
    beforeRequest: async () => { charged++; },
    transport: async (target, options) => {
      const url = new URL(String(target));
      assert.equal(url.host, "developer.starline.ru");
      calls.push((options?.method ?? "GET") + " " + url.pathname);
      if (url.pathname === "/json/v2/auth.slid") return auth();
      if (url.pathname.endsWith("/user_info")) {
        if (++listed === 1) return response({ code: 401 });
        return response({ code: 200, devices: [vendorDevice], shared_devices: [{ ...vendorDevice, alias: "Другой алиас" }] });
      }
      return response({ code: 200, data: { ...vendorDevice,
        position: { x: 37.502, y: 55.631, ts: +origin / 1000 }, activity_ts: +origin / 1000,
        common: { ts: +origin / 1000, battery_type: "volt", battery: 52.3 } } });
    },
  });
  const result = await adapter.list();
  assert.equal(result.devices.length, 1);
  assert.equal(result.devices[0].alias, vendorDevice.alias);
  assert.equal(result.devices[0].position?.speedKmh, 0);
  assert.equal(result.devices[0].voltageV, null);
  const detail = await adapter.detail(fixtureIds[0], result.accountId);
  assert.equal(detail.device.voltageV, 52.3);
  assert.equal(detail.device.position?.lat, vendorDevice.position.x);
  assert.deepEqual(calls, [
    "POST /json/v2/auth.slid", "GET /json/v2/user/" + accountId + "/user_info",
    "POST /json/v2/auth.slid", "GET /json/v2/user/" + accountId + "/user_info",
    "GET /json/v3/device/" + fixtureIds[0] + "/data",
  ]);
  assert.equal(charged, calls.length);
});

test("429, сбой сети и 2FA останавливают запрос с типизированным состоянием", async () => {
  const rate = new StarlineAdapter({ userToken: secret }, {
    now: () => +origin,
    transport: async (target) => String(target).endsWith("auth.slid") ? auth()
      : response({ code: 429 }, { status: 429, headers: { "retry-after": "120" } }),
  });
  await assert.rejects(rate.list(), (error) => error instanceof StarlineError && error.code === "LIMIT" && +error.retryAt! === +origin + 120_000);
  const down = new StarlineAdapter({ userToken: secret }, { transport: async () => { throw new Error("Сбой транспорта"); } });
  await assert.rejects(down.list(), { message: "NETWORK" });
  const interaction = new StarlineAdapter({ appId: "123", appSecret: secret, login: "test@example.invalid", passwordSha1: "a".repeat(40) }, {
    transport: async (target) => {
      const path = new URL(String(target)).pathname;
      if (path.endsWith("getCode/")) return response({ state: 1, desc: { code: "synthetic-code" } });
      if (path.endsWith("getToken/")) return response({ state: 1, desc: { token: "synthetic-token" } });
      return response({ state: 0, desc: { contactId: 1 } });
    },
  });
  await assert.rejects(interaction.list(), { message: "INTERACTION" });
  assert.equal(starlineCredentials({ STARLINE_MODE: "read", VELIBERI_MODE: "demo", STARLINE_USER_TOKEN: secret }), null);
  assert.equal(starlineCredentials(), null);
});

function device(index: number, when = origin, patch: Partial<StarlineReading> = {}): StarlineReading {
  return {
    externalId: fixtureIds[index], alias: "Трекер стенда " + (index + 1), typeCode: 139, connection: "ONLINE",
    activityAt: when, position: { lat: 55.631, lng: 37.50 + index / 100, fixAt: when, speedKmh: 0, accuracyM: 4 },
    voltageV: null, trackerPercent: null, telemetryAt: null, ...patch,
  };
}

function fixture(devices: StarlineReading[]) {
  return {
    list: async () => ({ accountId, devices }),
    detail: async (externalId: string) => {
      const reading = devices.find((row) => row.externalId === externalId)!;
      return { accountId, device: { ...reading, voltageV: 51.5, telemetryAt: reading.activityAt } };
    },
  };
}

let createdBikeId: number;
let linkedBikeId: number;
test("предпросмотр, повторный импорт, коллизии и конкурирующие операции", async () => {
  let readCount = 0;
  const source = fixture(fixtureIds.map((_, index) => device(index)));
  const list = source.list;
  source.list = async () => { readCount++; return list(); };
  assert.deepEqual((await Promise.all([syncStarline(source, origin), syncStarline(source, origin)])).sort(), ["ok", "waiting"]);
  assert.equal(readCount, 1);
  const [a, b, c] = await db.starlineDevice.findMany({ orderBy: { externalId: "asc" } });
  assert.equal(await db.bike.count(), 0);
  assert.equal(a.importedAt, null);
  assert.equal(a.alias, "Трекер стенда 1");
  const existing = await db.bike.create({ data: { code: "VB-520" } });
  linkedBikeId = existing.id;
  const first = { id: a.id, version: a.version, mode: "existing", bikeId: existing.id } as const;
  const second = { id: b.id, version: b.version, mode: "create", code: "VB-521" } as const;
  const third = { id: c.id, version: c.version, mode: "inventory" } as const;
  assert.equal(await applyStarlineChoices([first, second, third], actor, undefined, origin), 3);
  assert.equal(await applyStarlineChoices([first, second, third], actor, undefined, origin), 0);
  const created = await db.bike.findUniqueOrThrow({ where: { code: "VB-521" } });
  createdBikeId = created.id;
  assert.equal(created.lat, null);
  assert.equal(created.lng, null);
  assert.equal(created.gpsUpdatedAt, null);
  assert.equal(created.status, "REVIEW");
  const unassigned = await db.starlineDevice.findUniqueOrThrow({ where: { id: c.id } });
  assert.equal(unassigned.bikeId, null);
  assert.ok(unassigned.importedAt);
  await assert.rejects(applyStarlineChoices([{ ...third, version: unassigned.version, mode: "existing", bikeId: existing.id }], actor), /уже есть трекер/);
  await assert.rejects(applyStarlineChoices([{ ...third, version: unassigned.version, mode: "create", code: existing.code }], actor), /номер уже занят/);
  assert.equal(await db.bike.count(), 2);
  assert.equal(await db.starlineBindingEvent.count(), 3);
  assert.deepEqual(await Promise.all([db.contract.count(), db.client.count(), db.payment.count(), db.charge.count()]), [0, 0, 0, 0]);
});

test("задолженность и возврат независимы от GPS, отсутствие устройства и API сохраняют снимок", async () => {
  const tariff = await db.tariff.create({ data: { code: "fixture-052", name: "Стенд", periodDays: 14, price: 2500, unitText: "за период" } });
  const rental = await importRental({
    bikeId: createdBikeId, tariffId: tariff.id, fullName: "Синтетический Арендатор", passport: "00 00 000052",
    phone: "+7 000 000-00-52", telegramUsername: null, actorId: actor.uid, by: actor.name, sourceNumber: "ST052",
    startAt: addDays(origin, -15), nextChargeAt: addDays(startOfDay(origin), 2), price: 2500, periodDays: 14,
    openingDebt: 800, openingDueAt: null, paidFrom: null, paidThrough: null,
  }, origin);
  assert.equal(await db.payment.count(), 0);
  const status = await db.bike.findUniqueOrThrow({ where: { id: createdBikeId } });
  assert.equal(status.status, "RENTED");

  const older = device(1, step(-1), { connection: "OFFLINE", position: null });
  await db.$disconnect();
  assert.equal(await syncStarline(fixture([older]), step(5)), "ok");
  const offline = await db.starlineDevice.findUniqueOrThrow({ where: { bikeId: createdBikeId } });
  assert.equal(offline.connection, "OFFLINE");
  assert.equal(+offline.fixAt!, +origin);
  assert.equal(offline.voltageV, 51.5);
  assert.equal(await db.bike.count(), 2);
  assert.ok((await db.starlineDevice.findUniqueOrThrow({ where: { bikeId: linkedBikeId } })).missingSince);
  assert.equal((await db.contract.findUniqueOrThrow({ where: { id: rental.contractId } })).status, "ACTIVE");

  const denied = { ...fixture([]), list: async () => { throw new StarlineError("NETWORK"); } };
  assert.equal(await syncStarline(denied, step(10)), "error");
  assert.equal((await starlineHealth()).status, "ERROR");
  assert.equal((await starlineHealth()).lastSuccess, step(5).toISOString());
  assert.deepEqual(await db.starlineDevice.findUniqueOrThrow({ where: { bikeId: createdBikeId } }), offline);
  await returnBike(createdBikeId, step(11), { id: actor.uid, name: actor.name, contractId: rental.contractId });
  assert.equal((await db.bike.findUniqueOrThrow({ where: { id: createdBikeId } })).status, "STOCK");
  assert.equal((await db.charge.findFirstOrThrow({ where: { contractId: rental.contractId } })).amount, 800);
  assert.deepEqual(await db.starlineDevice.findUniqueOrThrow({ where: { bikeId: createdBikeId } }), offline);
});

test("ручная перепривязка сохраняет автора и основание, история и связи переживают восстановление", async () => {
  const moved = await db.starlineDevice.findUniqueOrThrow({ where: { bikeId: linkedBikeId } });
  const replacement = await db.bike.create({ data: { code: "VB-522" } });
  const reassignment = { id: moved.id, version: moved.version, mode: "existing", bikeId: replacement.id } as const;
  await assert.rejects(applyStarlineChoices([reassignment], actor), /основание/);
  assert.equal(await applyStarlineChoices([reassignment], actor, "Сверка инвентарной маркировки"), 1);
  assert.equal(await applyStarlineChoices([reassignment], actor, "Повтор"), 0);
  const event = await db.starlineBindingEvent.findFirstOrThrow({ where: { kind: "REASSIGNED" } });
  assert.equal(event.fromBikeId, linkedBikeId);
  assert.equal(event.toBikeId, replacement.id);
  assert.equal(event.actorId, actor.uid);
  assert.equal(event.reason, "Сверка инвентарной маркировки");
  await assert.rejects(db.starlineBindingEvent.delete({ where: { id: event.id } }));
  const snapshot = join(scratch, "snapshot.db");
  const restored = join(scratch, "restored.db");
  databaseCommand(env, "backup", [snapshot]);
  databaseCommand(env, "restore", [snapshot, restored]);
  const copy = new PrismaClient({ datasourceUrl: isolatedEnvironment(restored).DATABASE_URL });
  try {
    assert.equal((await copy.starlineDevice.findUniqueOrThrow({ where: { id: moved.id } })).bikeId, replacement.id);
    assert.deepEqual(await copy.starlineBindingEvent.findUniqueOrThrow({ where: { id: event.id } }), event);
    assert.deepEqual(await copy.$queryRawUnsafe("PRAGMA foreign_key_check"), []);
  } finally { await copy.$disconnect(); }
});
