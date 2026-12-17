import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { db } from "../src/lib/db";
import { addDays, startOfDay } from "../src/lib/dates";
import { debtors, ensureCharges, importRental, issueBike, recordPayment, returnBike } from "../src/lib/billing";
import { databaseCommand, isolatedEnvironment, stageTools } from "./local-runtime";

const directory = mkdtempSync(join(tmpdir(), "veliberi-finance-"));
const env = isolatedEnvironment(join(directory, "finance.db"));
const today = startOfDay(new Date("2026-11-15T12:00:00+03:00"));
const operator = { by: "Тестовый оператор", actorId: 1 };
let tariffId: number;
let sequence = 910;

before(async () => {
  Object.assign(process.env, env);
  databaseCommand(env, "migrate");
  tariffId = (await db.tariff.create({
    data: { code: "week", name: "Неделя", price: 4000, periodDays: 7, unitText: "в неделю" },
  })).id;
});

after(async () => {
  await db.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

async function fixture() {
  const number = ++sequence;
  const bike = await db.bike.create({ data: { code: `VB-${number}`, lat: 55.6, lng: 37.5 } });
  return {
    ...operator, bikeId: bike.id, tariffId, fullName: `Тестовый Арендатор ${number}`,
    passport: `00 00 000${number}`, phone: "+7 000 000-00-01", telegramUsername: null,
  };
}

function imported(input: Awaited<ReturnType<typeof fixture>>) {
  return {
    ...input, sourceNumber: "", startAt: addDays(today, -80), price: 3200, periodDays: 14,
    paidFrom: null, paidThrough: null, openingDebt: 0, openingDueAt: null, nextChargeAt: addDays(today, 7),
  } satisfies Parameters<typeof importRental>[0];
}

const child = promisify(execFile);
async function separateProcess(command: string, ...args: string[]) {
  const { stdout } = await child(process.execPath, ["--import", "tsx", "tests/financial-child.ts", command, today.toISOString(), ...args],
    { env, timeout: 45_000 });
  return JSON.parse(stdout.trim());
}

test("обычная выдача сохраняет первый период и проведённую оплату с автором", async () => {
  const person = await fixture();
  const result = await issueBike({ ...person, paidNow: true, method: "cash" }, today);
  const contract = await db.contract.findUniqueOrThrow({
    where: { id: result.contractId }, include: { charges: true, payments: true, paymentOperations: true, rentalImport: true },
  });
  assert.equal(contract.number, 1);
  assert.equal(contract.rentalImport, null);
  assert.equal(contract.charges[0].amount, 4000);
  assert.equal(contract.charges[0].paid, 4000);
  assert.equal(contract.payments[0].amount, 4000);
  assert.equal(contract.paymentOperations[0].source, "ISSUE");
  assert.equal(contract.paymentOperations[0].actorId, operator.actorId);
});

test("перенос без долга и с будущим оплаченным периодом оставляет оборот и график в корректном состоянии", async () => {
  const migration = imported(await fixture());
  const prepaid = { ...imported(await fixture()), paidFrom: addDays(today, -6), paidThrough: addDays(today, 12), nextChargeAt: addDays(today, 13) };
  const previous = await db.payment.aggregate({ _sum: { amount: true } });
  await assert.rejects(importRental({ ...prepaid, nextChargeAt: prepaid.paidThrough }, today), /оплаченного периода/);
  const plain = await importRental(migration, today);
  const advance = await importRental(prepaid, today);
  await ensureCharges(today);
  assert.deepEqual(await db.payment.aggregate({ _sum: { amount: true } }), previous);
  const contracts = await db.contract.findMany({
    where: { id: { in: [plain.contractId, advance.contractId] } },
    include: { charges: true, rentalImport: true, bike: { include: { events: true } } },
  });
  for (const contract of contracts) {
    assert.ok(contract.number < 0);
    assert.equal(contract.price, 3200);
    assert.equal(contract.periodDays, 14);
    assert.deepEqual(contract.charges, []);
    assert.deepEqual(contract.bike.events.map((event) => event.kind), ["rental_import"]);
  }
  assert.equal(+contracts.find(({ id }) => id === advance.contractId)!.rentalImport!.paidThrough!, +prepaid.paidThrough);
  await ensureCharges(addDays(today, 12));
  const first = await db.charge.findFirstOrThrow({ where: { contractId: advance.contractId } });
  assert.equal(+first.periodStart, +prepaid.nextChargeAt);
  assert.equal(first.amount, prepaid.price);
  assert.equal(+first.periodEnd, +addDays(prepaid.nextChargeAt, prepaid.periodDays));
});

test("начальный долг виден сразу, частичный платёж и возврат сохраняют открытый остаток и историю", async () => {
  const input = {
    ...imported(await fixture()), sourceNumber: "БД-251", openingDebt: 1500,
    openingDueAt: addDays(today, -4), nextChargeAt: addDays(today, 1),
  };
  const result = await importRental(input, today);
  const charge = await db.charge.findFirstOrThrow({ where: { contractId: result.contractId } });
  assert.equal(charge.kind, "OPENING_BALANCE");
  assert.equal((await debtors(today)).find((row) => row.contractId === result.contractId)?.sum, 1500);
  assert.equal(await db.payment.count({ where: { contractId: result.contractId } }), 0);
  await ensureCharges(today);
  const receipt = await recordPayment(charge.id, 500, "cash", operator.by, today, { requestId: randomUUID(), actorId: operator.actorId });
  await returnBike(input.bikeId, today, { id: operator.actorId, name: operator.by, contractId: result.contractId });
  assert.equal(await db.charge.count({ where: { contractId: result.contractId } }), 1);
  assert.equal((await debtors(today)).find((row) => row.contractId === result.contractId)?.sum, 1000);
  const closed = await db.contract.findUniqueOrThrow({
    where: { id: result.contractId }, include: { charges: true, bike: true, rentalImport: true },
  });
  assert.equal(closed.bike.status, "STOCK");
  assert.equal(closed.status, "CLOSED");
  assert.equal(closed.charges[0].paid, 500);
  assert.match(JSON.stringify(closed.closureAudit), /"openBalance":1000/);
  assert.match(JSON.stringify(closed.closureAudit), /"cancelled":\[\{/);
  assert.equal(closed.rentalImport?.openingDebt, 1500);
  assert.equal((await db.paymentOperation.findUniqueOrThrow({ where: { id: receipt.operationId } })).amount, 500);

  const snapshot = join(directory, "financial-backup.db");
  const restored = join(directory, "financial-restored.db");
  databaseCommand(env, "backup", [snapshot]);
  databaseCommand(env, "restore", [snapshot, restored]);
  const recoveredEnv = { ...env, DATABASE_URL: isolatedEnvironment(restored).DATABASE_URL };
  databaseCommand(recoveredEnv, "start-check");
  const recovered = new PrismaClient({ datasourceUrl: recoveredEnv.DATABASE_URL });
  try {
    assert.deepEqual(await recovered.rentalImport.findMany({ orderBy: { contractId: "asc" } }), await db.rentalImport.findMany({ orderBy: { contractId: "asc" } }));
    assert.deepEqual(await recovered.paymentOperation.findMany({ orderBy: { id: "asc" } }), await db.paymentOperation.findMany({ orderBy: { id: "asc" } }));
    assert.deepEqual(await recovered.charge.findMany({ orderBy: { id: "asc" } }), await db.charge.findMany({ orderBy: { id: "asc" } }));
  } finally { await recovered.$disconnect(); }
});

test("конкурентные процессы начисляют один раз и повторяют один ручной платёж без дубля", async () => {
  const input = { ...imported(await fixture()), openingDebt: 1500, nextChargeAt: addDays(today, 1) };
  const result = await importRental(input, today);
  assert.equal((await debtors(today)).find((row) => row.contractId === result.contractId)?.hasUndatedOpeningDebt, true);
  const runs = await Promise.all([separateProcess("charge"), separateProcess("charge")]);
  assert.equal(runs.reduce((sum, count) => sum + count, 0), 1);
  assert.equal(await separateProcess("charge"), 0);
  const charges = await db.charge.findMany({ where: { contractId: result.contractId }, orderBy: { dueAt: "asc" } });
  assert.deepEqual(charges.map((charge) => charge.kind), ["OPENING_BALANCE", "RENT"]);
  const requestId = randomUUID();
  const duplicate = await Promise.all([
    separateProcess("pay", String(charges[0].id), requestId, "2000"),
    separateProcess("pay", String(charges[0].id), requestId, "2000"),
  ]);
  assert.equal(duplicate[0].operationId, duplicate[1].operationId);
  assert.deepEqual(duplicate.map(({ replayed }) => replayed).sort(), [false, true]);
  const operation = await db.paymentOperation.findUniqueOrThrow({ where: { requestId }, include: { allocations: { orderBy: { id: "asc" } } } });
  assert.deepEqual(operation.allocations.map(({ amount, chargeId }) => [amount, chargeId]), [[1500, charges[0].id], [500, charges[1].id]]);
  await assert.rejects(recordPayment(charges[0].id, 2001, "transfer", "Дежурный", today, { requestId, actorId: 1 }), /другой операции/);
  const competitors = await Promise.allSettled([
    separateProcess("pay", String(charges[1].id), randomUUID(), "2700"),
    separateProcess("pay", String(charges[1].id), randomUUID(), "2700"),
  ]);
  assert.equal(competitors.filter(({ status }) => status === "fulfilled").length, 1);
  const remaining = await db.charge.findMany({ where: { contractId: result.contractId, paidAt: null } });
  assert.equal(remaining.length, 0);
  const summary = await db.payment.aggregate({ where: { contractId: result.contractId }, _sum: { amount: true } });
  assert.equal(summary._sum.amount, 4700);
});

test("откат при ошибке записи проводки убирает и изменения начисления, и заявку", async () => {
  const input = await fixture();
  const result = await issueBike({ ...input, paidNow: false, method: "cash" }, today);
  const charge = await db.charge.findFirstOrThrow({ where: { contractId: result.contractId } });
  await assert.rejects(recordPayment(charge.id, 1.5, "cash", operator.by, today), /целых рублях/);
  const requestId = randomUUID();
  await db.$executeRawUnsafe(`CREATE TRIGGER "test_refuse_payment" BEFORE INSERT ON "Payment"
    WHEN NEW."amount" = 773 BEGIN SELECT RAISE(ABORT, 'test only'); END`);
  try {
    await assert.rejects(recordPayment(charge.id, 773, "cash", operator.by, today, { requestId, actorId: 1 }));
    assert.equal((await db.charge.findUniqueOrThrow({ where: { id: charge.id } })).paid, 0);
    assert.equal(await db.paymentOperation.count({ where: { requestId } }), 0);
  } finally { await db.$executeRawUnsafe('DROP TRIGGER "test_refuse_payment"'); }
  const receipt = await recordPayment(charge.id, 773, "cash", operator.by, today, { requestId, actorId: 1 });
  assert.equal(receipt.replayed, false);
});

test("повтор бумажного договора, безномерный дубль и конфликт активных наборов блокируются", async () => {
  const data = { ...imported(await fixture()), sourceNumber: " ВЕЛ  19 " };
  const competing = { ...imported(await fixture()), sourceNumber: "вел 19" };
  const results = await Promise.allSettled([importRental(data, today), importRental(competing, today)]);
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  await assert.rejects(importRental({ ...imported(await fixture()), sourceNumber: "ВЕЛ 19" }, today), /уже перенесена/);
  const noNumber = imported(await fixture());
  const result = await importRental(noNumber, today);
  await assert.rejects(issueBike({ ...noNumber, paidNow: false, method: "cash" }, today), /действующая аренда/);
  await assert.rejects(db.contract.create({ data: {
    number: 87, clientId: result.clientId, bikeId: noNumber.bikeId, tariffId, price: 4000, periodDays: 7, startAt: today,
  } }), /Unique constraint/);
  await returnBike(noNumber.bikeId, today, { id: 1, name: operator.by, contractId: result.contractId });
  await assert.rejects(importRental(noNumber, today), /уже перенесена/);
});

test("миграция поверх SQLite Stage 01 сохраняет старые записи и откатывается при конфликтующих активных арендах", () => {
  const oldFile = join(directory, "from-stage01.db");
  const source = new DatabaseSync(oldFile);
  source.exec(readFileSync("prisma/migrations/0_init/migration.sql", "utf8"));
  source.exec(`
    INSERT INTO "Bike" (id, code, lat, lng, status) VALUES (10, 'VB-997', 0, 0, 'RENTED');
    INSERT INTO "Client" (id, fullName, phone, botLinkCode) VALUES (10, 'Тестовый', '', 'fixture');
    INSERT INTO "Tariff" (id, code, name, price, periodDays, unitText) VALUES (10, 'week', 'Неделя', 600, 7, '');
    INSERT INTO "Contract" (id, number, clientId, bikeId, tariffId, price, periodDays, startAt) VALUES
      (10, 10, 10, 10, 10, 600, 7, 0), (11, 11, 10, 10, 10, 600, 7, 0);
    INSERT INTO "Charge" (id, contractId, periodStart, periodEnd, dueAt, amount, paid) VALUES (10, 10, 0, 1, 0, 600, 150);
    INSERT INTO "Payment" (id, contractId, chargeId, amount) VALUES (10, 10, 10, 150);
  `);
  source.close();
  const oldEnv = isolatedEnvironment(oldFile);
  databaseCommand(oldEnv, "baseline");
  databaseCommand(oldEnv, "migrate", [], false);
  const afterFailure = new DatabaseSync(oldFile);
  try {
    assert.equal(afterFailure.prepare("SELECT amount FROM Payment WHERE id = 10").get()?.amount, 150);
    assert.equal(afterFailure.prepare("SELECT name FROM pragma_table_info('Charge') WHERE name = 'kind'").get(), undefined);
    assert.equal(afterFailure.prepare("SELECT count(*) AS total FROM Contract WHERE status = 'ACTIVE'").get()?.total, 2);
  } finally { afterFailure.close(); }
});
