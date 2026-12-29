import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { db } from "../src/lib/db";
import { importRental, issueBike, recordPayment, returnBike } from "../src/lib/billing";
import { addDays, startOfDay } from "../src/lib/dates";
import { addManualPenalty } from "../src/lib/penalties";
import { rentalStatus } from "../src/lib/bot/rental-status";
import { clusterProjected } from "../src/lib/fleet-map";
import { crmArchivePath, crmTilePath, fleetMapBike } from "../src/lib/fleet-map-data";
import { normalizeStarlineTracks, StarlineAdapter, StarlineError, type StarlineTracks } from "../src/lib/starline-api";
import { applyStarlineChoices } from "../src/lib/starline-fleet";
import { starlineRoute } from "../src/lib/starline-routes";
import { starlineHealth, syncStarline } from "../src/lib/starline-sync";
import { hasBikeFix } from "../src/lib/starline-view";
import { databaseCommand, isolatedEnvironment } from "./local-runtime";

const dir = mkdtempSync(join(tmpdir(), "veliberi-live-map-"));
const env = isolatedEnvironment(join(dir, "test.db"));
const now = new Date("2026-04-04T10:00:00Z");
const base = +now / 1000;
const date = (delta: number) => new Date(+now + delta * 1000);
const actor = { uid: 1, name: "Оператор стенда" };

before(async () => {
  Object.assign(process.env, env);
  databaseCommand(env, "migrate");
  await syncStarline({ list: async () => ({ accountId: "123", devices: [] }), detail: async () => { throw Error("Нет устройств"); } }, date(-120_000));
});
after(async () => {
  await db.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

test("ways: фиксированный read-only POST, UTC, порядок осей, разрывы и реальный ноль скорости", async () => {
  const way = [
    { type: "TZ" },
    { type: "TRACK", nodes: [{ x: 55.74, y: 37.61, t: base - 70, s: 0 }, { x: 0, y: 0, t: base - 60 }, { x: 55.75, y: 37.62, t: base - 50 }] },
    { type: "NO_SIGNAL" },
    { type: "TRACK", nodes: [{ x: 55.76, y: 37.63, t: base - 20, s: 17 }, { x: 55.78, y: 37.65, t: base + 70 }] },
  ];
  const expected = [
    [{ lat: 55.74, lng: 37.61, at: base - 70, speed: 0 }],
    [{ lat: 55.75, lng: 37.62, at: base - 50, speed: null }],
    [{ lat: 55.76, lng: 37.63, at: base - 20, speed: 17 }],
  ];
  assert.deepEqual(normalizeStarlineTracks(way, base - 90, base), expected);
  let requests = 0;
  let paused: Date | undefined;
  const adapter = new StarlineAdapter({ userToken: "fixture" }, {
    now: () => +now,
    beforeRequest: async () => { requests++; },
    onLimit: async (time) => { paused = time; },
    transport: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/json/v2/auth.slid") return Response.json({ user_id: 123, code: 200 }, { headers: { "set-cookie": "slnet=test_cookie; Secure" } });
      assert.equal(url.origin + url.pathname, "https://developer.starline.ru/json/v1/device/555/ways");
      assert.equal(init?.method, "POST");
      assert.equal(new Headers(init?.headers).get("cookie"), "slnet=test_cookie");
      assert.deepEqual(JSON.parse(String(init.body)), { begin: base - 90, end: base, split_way: false, dt_max: 2 });
      return requests === 2 ? Response.json({ code: 200, way })
        : Response.json({ code: 429 }, { headers: { "retry-after": "120" } });
    },
  });
  assert.deepEqual(await adapter.ways("555", "123", base - 90, base), expected);
  await assert.rejects(() => adapter.ways("555", "999", base - 90, base), { code: "ACCOUNT" });
  await assert.rejects(() => adapter.ways("555", "123", base - 90, base), { code: "LIMIT" });
  assert.equal(+paused!, +now + 120_000);
  assert.equal(requests, 3);
});

test("кэш маршрута, атомарный лимит, параллельный запрос и перепривязка", async () => {
  const first = await db.bike.create({ data: { code: "VB-MAP-1" } });
  const second = await db.bike.create({ data: { code: "VB-MAP-2" } });
  const device = await db.starlineDevice.create({ data: { externalId: "555", lastSeenAt: now, connection: "ONLINE", lat: 55.74, lng: 37.61, fixAt: date(-100) } });
  await applyStarlineChoices([{ id: device.id, version: 0, mode: "existing", bikeId: first.id }], actor, undefined, date(-90_000));
  let calls = 0;
  const source = { ways: async (_id: string, _account: string, from: number) => {
    calls++;
    return [[{ lat: 55.74, lng: 37.61, at: from, speed: null }]];
  } };
  const entry = await starlineRoute(first.code, base - 86_399, base - 1, source, now);
  assert.equal(entry.tracks.length, 1);
  assert.deepEqual(await starlineRoute(first.code, base - 86_399, base - 1, null, now), entry);
  await assert.rejects(() => starlineRoute(first.code, base - 90, base, source, now), { code: "LIMIT" });
  assert.equal(calls, 1);
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<StarlineTracks>();
  const future = date(601);
  const fetching = starlineRoute(first.code, base - 90, base, { ways: async () => {
    started.resolve();
    return response.promise;
  } }, future);
  await started.promise;
  await assert.rejects(() => starlineRoute(first.code, base - 90, base, source, future), /уже загружается/);
  await applyStarlineChoices([{ id: device.id, version: 1, mode: "existing", bikeId: second.id }], actor, "Перенос стенда", date(602));
  response.resolve(entry.tracks);
  await assert.rejects(fetching, /Привязка изменилась/);
  await assert.rejects(() => starlineRoute(first.code, base - 90, base, source, date(720)), /нет подтверждённой привязки/);
  const clipped = await starlineRoute(second.code, base - 90, base + 700, source, date(720));
  assert.equal(clipped.begin, base + 602);
  assert.equal(clipped.clipped, true);
  assert.equal(hasBikeFix(await db.starlineDevice.findUniqueOrThrow({ where: { id: device.id } }), date(720)), false);
  assert.equal((await db.bike.findUniqueOrThrow({ where: { id: second.id } })).status, "STOCK");
});

test("сбой не превращается в пустой кэш, пустой маршрут кэшируется, координаты стареют отдельно от связи", async () => {
  const device = await db.starlineDevice.create({ data: { externalId: "777", lastSeenAt: now, connection: "OFFLINE", lat: 55.74, lng: 37.61, fixAt: date(-1800) } });
  await applyStarlineChoices([{ id: device.id, version: 0, mode: "create", code: "VB-REVIEW" }], actor, undefined, date(-1200));
  const bike = await db.bike.findUniqueOrThrow({ where: { code: "VB-REVIEW" }, include: { starlineDevice: true } });
  const map = fleetMapBike({ ...bike, contracts: [] }, await starlineHealth(), now);
  assert.equal(map.label, "Требует сверки");
  assert.equal(map.connection, "OFFLINE");
  assert.equal(map.position?.stale, true);
  await assert.rejects(() => starlineRoute(bike.code, base - 90, base, { ways: async () => { throw new StarlineError("NETWORK"); } }, now), { code: "NETWORK" });
  let calls = 0;
  const empty = { ways: async () => { calls++; return []; } };
  assert.deepEqual((await starlineRoute(bike.code, base - 90, base, empty, now)).tracks, []);
  assert.deepEqual((await starlineRoute(bike.code, base - 90, base, empty, now)).tracks, []);
  assert.equal(calls, 1);
});

test("карта обновляет долг после частичной оплаты и статус после возврата без изменения GPS", async () => {
  const bike = await db.bike.findUniqueOrThrow({ where: { code: "VB-REVIEW" } });
  const tariff = await db.tariff.create({ data: { code: "fixture-053", name: "Стенд", periodDays: 14, price: 2500, unitText: "за период" } });
  const input = {
    bikeId: bike.id, tariffId: tariff.id, fullName: "Синтетический Арендатор", passport: "00 00 000053",
    phone: "+7 000 000-00-53", telegramUsername: null, actorId: actor.uid, by: actor.name,
  };
  await assert.rejects(() => issueBike({ ...input, paidNow: false, method: "CASH" }, now), /не на складе/);
  const result = await importRental({
    ...input, sourceNumber: "ST053",
    startAt: addDays(now, -15), nextChargeAt: addDays(startOfDay(now), 2), price: 2500, periodDays: 14,
    openingDebt: 800, openingDueAt: null, paidFrom: null, paidThrough: null,
  }, now);
  const read = async () => fleetMapBike(await db.bike.findUniqueOrThrow({
    where: { id: bike.id },
    include: { starlineDevice: true, contracts: { where: { status: "ACTIVE" }, include: { client: true, rentalImport: true, charges: true } } },
  }), await starlineHealth(), now);
  await addManualPenalty({ contractId: result.contractId, code: "NO_NOTICE", occurredAt: now,
    basis: "Синтетическая сверка карты и Telegram", requestId: "stage054-map-penalty" }, actor, now);
  const active = await read();
  assert.equal(active.kind, "debt");
  assert.equal(active.contract?.id, result.contractId);
  assert.equal(active.debt, 1300);
  const [telegram] = await rentalStatus(result.clientId, now);
  assert.equal(telegram.payable.total, active.debt);
  assert.equal(telegram.payable.penalties, 500);
  const charge = await db.charge.findFirstOrThrow({ where: { contractId: result.contractId, kind: "OPENING_BALANCE" } });
  await recordPayment(charge.id, 300, "CASH", actor.name, now);
  assert.equal((await read()).debt, 1000);
  assert.equal((await rentalStatus(result.clientId, now))[0].payable.total, 1000);
  await returnBike(bike.id, now, { id: actor.uid, name: actor.name, contractId: result.contractId });
  const returned = await read();
  assert.equal(returned.label, "На складе");
  assert.equal(returned.kind, "stock");
  assert.equal(returned.contract, undefined);
  assert.deepEqual(returned.position, active.position);
  assert.equal((await db.charge.findUniqueOrThrow({ where: { id: charge.id } })).paid, 300);
  const [closedTelegram] = await rentalStatus(result.clientId, now);
  assert.equal(closedTelegram.closed, true);
  assert.equal(closedTelegram.payable.total, 1000);
});

test("группировка на границе ячеек и полный состав для 68 и 150; тайлы только origin CRM", () => {
  const adjacent = clusterProjected([{ x: 51, y: 52, item: 1 }, { x: 53, y: 50, item: 2 }]);
  assert.deepEqual(adjacent.map((group) => group.items), [[1, 2]]);
  for (const size of [68, 150]) {
    const groups = clusterProjected(Array.from({ length: size }, (_, i) => ({ x: i * 18, y: i % 3, item: i })));
    assert.equal(groups.flatMap((group) => group.items).length, size);
    assert.ok(groups.length < size);
  }
  for (const unsafe of ["https://tiles.example/{z}/{x}/{y}.png", "//tiles.example/{z}/{x}/{y}.png", "/../{z}/{x}/{y}.png"]) {
    process.env.CRM_MAP_TILE_PATH = unsafe;
    assert.equal(crmTilePath(), null);
  }
  process.env.CRM_MAP_TILE_PATH = "/map-tiles/{z}/{x}/{y}.png";
  assert.equal(crmTilePath(), process.env.CRM_MAP_TILE_PATH);
  process.env.CRM_MAP_TILE_PATH = "";
  for (const unsafe of ["//tiles.example/moscow.pmtiles", "/map-data/../moscow.pmtiles", "/map-data/moscow.pmtiles?test=1"]) {
    process.env.CRM_MAP_PMTILES_PATH = unsafe;
    assert.equal(crmArchivePath(), null);
  }
  process.env.CRM_MAP_PMTILES_PATH = "/map-data/moscow-20261217.pmtiles";
  assert.equal(crmArchivePath(), process.env.CRM_MAP_PMTILES_PATH);
  process.env.CRM_MAP_PMTILES_PATH = "";
});
