import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { db } from "../src/lib/db";
import { issueBike, recordPayment, returnBike } from "../src/lib/billing";
import { DEMO_DATABASE_MARKER, DEMO_DATABASE_URL, isDemo, LEGACY_DEMO_PASSWORD } from "../src/lib/demo";
import { isStationary, sendGuardCommand, sendLockCommand, syncGps } from "../src/lib/gps";
import { confirmPaymentIntent, createBindIntent, createPaymentIntent, payClientDebt, runAutopay, syncAllLocks, syncLock } from "../src/lib/payments";
import { checkGuards, setGuard } from "../src/lib/rider";
import { signCourier, signSession, verifyCourier, verifySession } from "../src/lib/session";
import { databaseCommand, executeLocal, isolatedEnvironment, stageTools, testerName, testerPhone } from "./local-runtime";

const directory = mkdtempSync(join(tmpdir(), "veliberi-stage01-"));
const file = join(directory, "crm.db");
const env = isolatedEnvironment(file);
const now = new Date();
const past = new Date(now.getTime() - 7 * 86400_000);

before(() => {
  Object.assign(process.env, env);
  databaseCommand(env, "migrate");
});

after(async () => {
  await db.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

test("старт ничего не наполняет, учётная запись создаётся только явно", async () => {
  databaseCommand(env, "start-check");
  assert.equal(await db.user.count(), 0);
  assert.equal(await db.tariff.count(), 0);
  executeLocal([stageTools.tsx, "prisma/create-admin.ts"], { ...env, ADMIN_PASSWORD: LEGACY_DEMO_PASSWORD }, false);
  executeLocal([stageTools.tsx, "prisma/create-admin.ts"], env);
  executeLocal([stageTools.tsx, "prisma/create-admin.ts"], env, false);
  assert.equal(await db.user.count(), 1);
  assert.equal(await db.tariff.count(), 3);
});

test("подмена режима и старый флаг сброса не открывают демо или seed", async () => {
  for (const candidate of [
    { ...env, VELIBERI_MODE: "demo" },
    { ...env, VELIBERI_MODE: "oops" },
    { ...env, DEMO_RESET_ON_START: "1" },
  ]) {
    databaseCommand(candidate, "start-check", [], false);
    executeLocal([stageTools.tsx, "prisma/seed.ts"], candidate, false);
  }
  await db.setting.create({ data: { key: DEMO_DATABASE_MARKER, value: "1" } });
  databaseCommand(env, "start-check", [], false);
  await db.setting.delete({ where: { key: DEMO_DATABASE_MARKER } });
  assert.equal(await db.user.count(), 1);
  assert.equal(await db.tariff.count(), 3);
});

test("режимы и типы JWT изолированы даже с одинаковым секретом", async () => {
  const admin = await signSession({ uid: 1, name: "Оператор", credential: "version" });
  assert.equal((await verifySession(admin))?.uid, 1);
  assert.equal(await verifyCourier(admin), null);
  await assert.rejects(signCourier({ cid: 1 }));
  try {
    process.env.VELIBERI_MODE = "demo";
    process.env.DATABASE_URL = DEMO_DATABASE_URL;
    assert.equal(isDemo(), true);
    assert.equal(await verifySession(admin), null);
    const courier = await signCourier({ cid: 1 });
    assert.equal((await verifyCourier(courier))?.cid, 1);
    assert.equal(await verifySession(courier), null);
    process.env.VELIBERI_MODE = "crm";
    assert.equal(await verifyCourier(courier), null);
  } finally {
    Object.assign(process.env, env);
  }
});

test("защита запрещает операции тестового банка и телеметрию даже при существующих демо-настройках", async () => {
  const bike = await db.bike.create({ data: { code: "VB-903", lat: 55.64, lng: 37.51 } });
  const tariff = await db.tariff.findUniqueOrThrow({ where: { code: "week" } });
  const deal = await issueBike({
    fullName: testerName, passport: "00 00 000001", phone: testerPhone, telegramUsername: null,
    bikeId: bike.id, tariffId: tariff.id, paidNow: false, method: "cash", by: "Оператор",
  }, past);
  await db.client.update({ where: { id: deal.clientId }, data: { autopay: true } });
  await db.paymentCard.create({ data: {
    clientId: deal.clientId, token: "fixture-card", brand: "mir", last4: "0001", expMonth: 1, expYear: 2030, isDefault: true,
  } });
  const pending = await db.paymentIntent.create({ data: { clientId: deal.clientId, amount: 4000, method: "sbp" } });
  const before = await db.bike.findUniqueOrThrow({ where: { id: bike.id } });
  await assert.rejects(createPaymentIntent(deal.clientId, { method: "sbp" }), /недоступен/);
  await assert.rejects(createBindIntent(deal.clientId, "/app/pay"), /недоступен/);
  await assert.rejects(confirmPaymentIntent(pending.id, deal.clientId), /недоступен/);
  await assert.rejects(payClientDebt(deal.clientId, 4000, "sbp", "Тестовый банк"), /недоступен/);
  assert.equal(await runAutopay(), 0);
  assert.equal(await syncGps(), 0);
  assert.equal(await checkGuards(), 0);
  assert.equal(await isStationary(bike.id), false);
  assert.equal(await sendLockCommand(bike.code, true), false);
  assert.equal(await sendGuardCommand(bike.code, true), false);
  await assert.rejects(setGuard(deal.clientId, true), /недоступна/);
  assert.equal(await syncLock(bike.id), "disabled");
  await syncAllLocks();
  assert.deepEqual(await db.bike.findUniqueOrThrow({ where: { id: bike.id } }), before);
  assert.equal(await db.gpsPoint.count(), 0);
  assert.equal(await db.payment.count(), 0);
  assert.equal(await db.paymentIntent.count(), 1);
  assert.equal((await db.paymentIntent.findUniqueOrThrow({ where: { id: pending.id } })).status, "PENDING");
});

test("ручная оплата и возврат сохраняются при перезапуске и восстанавливаются из снимка", async () => {
  const contract = await db.contract.findFirstOrThrow();
  const charge = await db.charge.findFirstOrThrow();
  await recordPayment(charge.id, 1000, "transfer", "Оператор", now);
  await returnBike(contract.bikeId, now);
  const snapshot = join(directory, "backup.db");
  const restored = join(directory, "restored.db");
  databaseCommand(env, "backup", [snapshot]);
  databaseCommand(env, "backup", [snapshot], false);
  databaseCommand(env, "restore", [snapshot, restored]);
  databaseCommand(env, "restore", [snapshot, file], false);
  databaseCommand(env, "start-check");
  const recoveredEnv = { ...env, DATABASE_URL: isolatedEnvironment(restored).DATABASE_URL };
  databaseCommand(recoveredEnv, "start-check");
  const recovered = new PrismaClient({ datasourceUrl: recoveredEnv.DATABASE_URL });
  try {
    assert.deepEqual(await recovered.payment.findMany(), await db.payment.findMany());
    assert.equal((await recovered.charge.findUniqueOrThrow({ where: { id: charge.id } })).paid, 1000);
    assert.equal((await recovered.contract.findUniqueOrThrow({ where: { id: contract.id } })).status, "CLOSED");
    assert.equal((await recovered.bike.findUniqueOrThrow({ where: { id: contract.bikeId } })).status, "STOCK");
    assert.equal(await recovered.client.count(), 1);
    assert.equal(await recovered.user.count(), 1);
  } finally {
    await recovered.$disconnect();
  }
});

test("исходная SQLite от db push получает baseline без повторного создания таблиц", async () => {
  const legacyFile = join(directory, "legacy.db");
  const legacy = isolatedEnvironment(legacyFile);
  assert.equal(existsSync(legacyFile), false);
  const sqlite = new DatabaseSync(legacyFile);
  sqlite.exec(readFileSync("prisma/migrations/0_init/migration.sql", "utf8"));
  sqlite.prepare('INSERT INTO "Bike" (code, lat, lng) VALUES (?, ?, ?)').run("VB-999", 55.6, 37.5);
  sqlite.close();
  const legacyDb = new PrismaClient({ datasourceUrl: legacy.DATABASE_URL });
  try {
    databaseCommand(legacy, "start-check", [], false);
    databaseCommand(legacy, "backup", [join(directory, "legacy-backup.db")]);
    databaseCommand(legacy, "baseline");
    databaseCommand(legacy, "migrate");
    databaseCommand(legacy, "start-check");
    assert.equal(await legacyDb.bike.count({ where: { code: "VB-999" } }), 1);
  } finally {
    await legacyDb.$disconnect();
  }
});
