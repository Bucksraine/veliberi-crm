import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { balanceOf } from "../src/lib/balance";
import { debtors, ensureCharges, importRental, issueBike, recordPayment, returnBike } from "../src/lib/billing";
import { deliverTelegram } from "../src/lib/bot/delivery";
import { paymentSelection } from "../src/lib/bot/payment-claims";
import { rentalStatus, rentalStatusText } from "../src/lib/bot/rental-status";
import { runReminders } from "../src/lib/bot/reminders";
import type { ActiveTelegramPolicy } from "../src/lib/bot/config";
import { db } from "../src/lib/db";
import { addDays, startOfDay } from "../src/lib/dates";
import { addManualPenalty, correctPenalty, runDelayedReturnPenalties, type DelayedReturnPolicy } from "../src/lib/penalties";
import { MANUAL_PENALTIES, type ManualPenaltyCode } from "../src/lib/penalty-catalog";
import { databaseCommand, isolatedEnvironment } from "./local-runtime";

const directory = mkdtempSync(join(tmpdir(), "veliberi-penalty-"));
const env = isolatedEnvironment(join(directory, "penalty.db"));
const operator = { uid: 12, name: "Тестовый оператор" };
const origin = new Date("2026-12-18T10:30:00+03:00");
let serial = 0;

before(() => {
  Object.assign(process.env, env);
  databaseCommand(env, "migrate");
});

after(async () => {
  await db.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

async function input(periodDays: number) {
  const index = ++serial;
  const tariff = await db.tariff.upsert({
    where: { code: "fixture-" + periodDays }, update: {},
    create: { code: "fixture-" + periodDays, name: "Тариф " + periodDays, price: 1800, periodDays, unitText: "за период" },
  });
  const bike = await db.bike.create({ data: { code: "VB-41" + index, lat: 55, lng: 37 } });
  return { bikeId: bike.id, tariffId: tariff.id, fullName: "Синтетический Арендатор " + index,
    passport: "00 00 " + String(index).padStart(6, "0"), phone: "+7 000 000-00-01", telegramUsername: null,
    by: operator.name, actorId: operator.uid };
}

async function rental(periodDays: number, when = origin, paidNow = true) {
  const source = await input(periodDays);
  return { ...await issueBike({ ...source, method: "cash", paidNow }, when), bikeId: source.bikeId };
}

async function close(contractId: number, bikeId: number, now: Date) {
  await returnBike(bikeId, now, { id: operator.uid, name: operator.name, contractId });
}

function manual(contractId: number, code: ManualPenaltyCode, when = origin, basis = "Синтетический акт № 1") {
  return { contractId, code, occurredAt: when, basis, requestId: randomUUID() };
}
const rentRows = (contractId: number) => db.charge.findMany({ where: { contractId, kind: "RENT" }, orderBy: { periodStart: "asc" } });

test("тарифы 1, 7, 14 и 30 дней продлеваются в прежнем договоре", async () => {
  for (const days of [1, 7, 14, 30]) {
    const current = await rental(days);
    const renewal = addDays(startOfDay(origin), days);
    await Promise.all([ensureCharges(addDays(origin, days - 1)), ensureCharges(addDays(origin, days - 1))]);
    const [first, next] = await rentRows(current.contractId);
    assert.equal(+first.periodEnd, +renewal);
    assert.equal(+next.periodStart, +first.periodEnd);
    assert.equal(+next.periodEnd, +addDays(renewal, days));
    await recordPayment(next.id, 1800, "cash", operator.name, addDays(origin, days - 1));
    await close(current.contractId, current.bikeId, addDays(origin, days));
    assert.equal(await db.contract.count({ where: { bikeId: current.bikeId } }), 1);
    assert.equal(await db.payment.count({ where: { contractId: current.contractId } }), 2);
    assert.equal((await rentRows(current.contractId)).filter((charge) => charge.paid > 0).length, 2);
  }
});

test("обычная просрочка и продление учитывают штраф без сдвига существующей сетки периодов", async () => {
  const current = await rental(3);
  const late = addDays(origin, 4);
  await ensureCharges(late);
  const { id } = await addManualPenalty(manual(current.contractId, "NO_NOTICE", late), operator, late);
  const fine = await db.penalty.findUniqueOrThrow({ where: { id }, include: { charge: true } });
  const next = (await rentRows(current.contractId))[1];
  assert.equal(+next.periodStart, +addDays(startOfDay(origin), 3));
  assert.deepEqual((await debtors(late)).find((row) => row.contractId === current.contractId)?.balance,
    { rent: 1800, penalties: 500, opening: 0, total: 2300 });
  await recordPayment(next.id, 2000, "cash", operator.name, late);
  assert.equal((await db.charge.findUniqueOrThrow({ where: { id: fine.chargeId } })).paid, 200);
  assert.equal((await rentalStatus(current.clientId, late))[0].debt, 300);
  await recordPayment(fine.chargeId, 300, "cash", operator.name, late);
  assert.equal((await rentalStatus(current.clientId, late))[0].debt, 0);
  assert.equal(+(await rentRows(current.contractId))[1].periodStart, +addDays(startOfDay(origin), 3));
  await close(current.contractId, current.bikeId, late);
});

test("ручной каталог, повторы операции и параллельный ввод одного события", async () => {
  const current = await rental(14);
  for (const [code, item] of Object.entries(MANUAL_PENALTIES)) {
    const request = manual(current.contractId, code as ManualPenaltyCode);
    const responses = await Promise.all([addManualPenalty(request, operator, origin), addManualPenalty(request, operator, origin)]);
    assert.equal(responses[0].id, responses[1].id);
    assert.deepEqual(responses.map((response) => response.replayed).sort(), [false, true]);
    const entry = await db.penalty.findUniqueOrThrow({ where: { id: responses[0].id }, include: { charge: true } });
    assert.equal(entry.originalAmount, item.amount);
    assert.equal(entry.charge.kind, "PENALTY");
    assert.equal(entry.actorId, operator.uid);
    await assert.rejects(addManualPenalty({ ...request, requestId: randomUUID(), basis: " синтетический  акт № 1 " }, operator, origin), /уже зарегистрирован/);
  }
  assert.equal(await db.penalty.count({ where: { charge: { contractId: current.contractId } } }), 4);
  assert.equal(await db.payment.count({ where: { contractId: current.contractId } }), 1);
  await close(current.contractId, current.bikeId, addDays(origin, 2));
});

test("корректировка сохраняет основание и право сверки при уже принятой оплате", async () => {
  const current = await rental(7);
  const { id } = await addManualPenalty(manual(current.contractId, "TAMPERING"), operator, origin);
  const penalty = await db.penalty.findUniqueOrThrow({ where: { id } });
  await recordPayment(penalty.chargeId, 700, "cash", operator.name, origin);
  const action = { contractId: current.contractId, penaltyId: id, amount: 700, expectedAmount: 5000,
    basis: "Сверка синтетического акта", requestId: randomUUID() };
  await assert.rejects(correctPenalty({ ...action, amount: 0 }, operator, origin), /отдельная сверка/);
  const first = await correctPenalty(action, operator, origin);
  assert.equal((await correctPenalty(action, operator, origin)).id, first.id);
  const corrected = await db.charge.findUniqueOrThrow({ where: { id: penalty.chargeId } });
  assert.equal(corrected.amount, 700);
  assert.equal(corrected.paid, 700);
  assert.deepEqual(await db.penaltyCorrection.findMany({ where: { penaltyId: id }, select: { before: true, after: true, actorId: true, basis: true } }),
    [{ before: 5000, after: 700, actorId: operator.uid, basis: action.basis }]);
  assert.equal(await db.payment.count({ where: { chargeId: penalty.chargeId } }), 1);
  await assert.rejects(db.penaltyCorrection.delete({ where: { id: first.id } }));
  await close(current.contractId, current.bikeId, addDays(origin, 1));
});

test("параллельная оплата и корректировка не переписывают оплаченную сумму", async () => {
  const current = await rental(21);
  const { id } = await addManualPenalty(manual(current.contractId, "TAMPERING"), operator, origin);
  const entry = await db.penalty.findUniqueOrThrow({ where: { id } });
  const result = await Promise.allSettled([
    recordPayment(entry.chargeId, 750, "cash", operator.name, origin),
    correctPenalty({ penaltyId: id, contractId: current.contractId, amount: 500, expectedAmount: 5000,
      basis: "Сверка", requestId: randomUUID() }, operator, origin),
  ]);
  assert.equal(result.filter((item) => item.status === "fulfilled").length, 1);
  const charge = await db.charge.findUniqueOrThrow({ where: { id: entry.chargeId } });
  assert.ok(charge.amount >= charge.paid);
  assert.equal((await db.payment.aggregate({ where: { chargeId: entry.chargeId }, _sum: { amount: true } }))._sum.amount ?? 0, charge.paid);
  await close(current.contractId, current.bikeId, addDays(origin, 1));
});

test("возврат сохраняет долги и не создаёт возврат за остаток оплаченного периода", async () => {
  const current = await rental(30);
  const { id } = await addManualPenalty(manual(current.contractId, "NO_CONTRACT"), operator, origin);
  const { chargeId } = await db.penalty.findUniqueOrThrow({ where: { id } });
  await close(current.contractId, current.bikeId, addDays(origin, 2));
  await assert.rejects(addManualPenalty(manual(current.contractId, "NO_NOTICE"), operator, addDays(origin, 2)), /действующей аренде/);
  await ensureCharges(addDays(origin, 60));
  assert.equal((await rentRows(current.contractId)).length, 1);
  assert.equal((await debtors(addDays(origin, 60))).find((row) => row.contractId === current.contractId)?.balance.penalties, 500);
  assert.equal(await db.payment.count({ where: { contractId: current.contractId } }), 1);
  await recordPayment(chargeId, 500, "cash", operator.name, addDays(origin, 60));
  assert.equal((await rentalStatus(current.clientId, addDays(origin, 60))).length, 0);
});

test("автоматический расчёт отключён в runtime, тестовые окна не дублируются и не пересчитывают перенос", async () => {
  const importedInput = await input(14);
  const imported = await importRental({
    ...importedInput, sourceNumber: "ST-041", startAt: addDays(origin, -20), nextChargeAt: addDays(origin, 1),
    price: 2400, periodDays: 14, openingDebt: 1700, openingDueAt: null, paidFrom: null, paidThrough: null,
  }, origin);
  await assert.rejects(addManualPenalty(manual(imported.contractId, "TAMPERING", addDays(origin, -1)), operator, origin), /предшествует/);
  const asOf = addDays(origin, 3);
  assert.equal(await runDelayedReturnPenalties(asOf), 0);
  const historical = { from: addDays(origin, -5), until: addDays(origin, -4) };
  const eligible = { from: addDays(origin, 2), until: addDays(origin, 3) };
  const isolatedPolicy: DelayedReturnPolicy = {
    revision: "synthetic-windows-only",
    windows: (facts) => facts.rentalImport ? [historical, eligible, eligible] : [],
  };
  const runs = await Promise.all([runDelayedReturnPenalties(asOf, isolatedPolicy), runDelayedReturnPenalties(asOf, isolatedPolicy)]);
  assert.deepEqual(runs.sort(), [0, 1]);
  await db.$disconnect();
  assert.equal(await runDelayedReturnPenalties(asOf, isolatedPolicy), 0);
  const charges = await db.charge.findMany({ where: { contractId: imported.contractId, kind: { not: "RENT" } } });
  assert.deepEqual(balanceOf(charges), { rent: 0, penalties: 1000, opening: 1700, total: 2700 });
  await close(imported.contractId, importedInput.bikeId, asOf);
  assert.equal(await runDelayedReturnPenalties(addDays(asOf, 2), isolatedPolicy), 0);
});

test("Telegram совмещает окончание оплаченного периода с долгом и сверяет остаток перед доставкой", async () => {
  const current = await rental(5);
  const chat = "41001";
  const policy: ActiveTelegramPolicy = { mode: "test", adminChatId: chat, allowedChats: new Set([chat]), dailyLimit: 10 };
  await db.client.update({ where: { id: current.clientId }, data: { telegramChatId: chat, telegramVerifiedAt: origin } });
  const before = addDays(origin, 4);
  const { id } = await addManualPenalty(manual(current.contractId, "NO_NOTICE", before), operator, before);
  const { chargeId } = await db.penalty.findUniqueOrThrow({ where: { id } });
  await ensureCharges(before);
  const renewal = (await rentRows(current.contractId))[1];
  await runReminders(before, policy);
  await db.$disconnect();
  await runReminders(before, policy);
  const queued = await db.botMessage.findMany({ where: { clientId: current.clientId, kind: "overdue" } });
  assert.equal(queued.length, 1);
  assert.equal(queued[0].expectedRenewalId, renewal.id);
  assert.match(queued[0].text, /заканчивается оплаченный период/);
  assert.match(queued[0].text, /Штрафы — 500/);
  let sent = 0;
  assert.equal((await deliverTelegram(policy, async () => String(++sent), before))?.status, "SENT");
  const due = addDays(before, 1);
  await runReminders(due, policy);
  assert.equal((await paymentSelection(chat, { chargeId, kind: "debt" }, due))?.amount, 2300);
  const text = await rentalStatusText(current.clientId, due);
  assert.match(text, /Аренда — 1.800/);
  assert.match(text, /Штрафы — 500/);
  assert.match(text, /Всего к оплате — <b>2.300/);
  await recordPayment(renewal.id, 2000, "cash", operator.name, due);
  assert.match(await rentalStatusText(current.clientId, due), /Всего к оплате — <b>300/);
  assert.equal((await deliverTelegram(policy, async () => String(++sent), due))?.status, "SKIPPED");
  assert.equal(sent, 1);
  await close(current.contractId, current.bikeId, due);
});

test("восстановление переносит начисления, оплаты, корректировки и частичную уникальность периода", async () => {
  const contract = await rental(10);
  const charges = await rentRows(contract.contractId);
  const { id: _, ...data } = charges[0];
  await assert.rejects(db.charge.create({ data }));
  const snapshot = join(directory, "snapshot.db");
  const restored = join(directory, "restored.db");
  databaseCommand(env, "backup", [snapshot]);
  databaseCommand(env, "restore", [snapshot, restored]);
  const copy = new PrismaClient({ datasourceUrl: isolatedEnvironment(restored).DATABASE_URL });
  try {
    assert.ok(await copy.penalty.count());
    assert.ok(await copy.penaltyCorrection.count());
    assert.deepEqual(await copy.penalty.findMany({ orderBy: { id: "asc" }, include: { charge: { include: { payments: true } }, corrections: true } }),
      await db.penalty.findMany({ orderBy: { id: "asc" }, include: { charge: { include: { payments: true } }, corrections: true } }));
    await assert.rejects(copy.charge.create({ data }));
  } finally { await copy.$disconnect(); }
});
