import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import type { Update, UserFromGetMe } from "grammy/types";
import { db } from "../src/lib/db";
import { importRental, issueBike, recordPayment } from "../src/lib/billing";
import { addDays, startOfDay } from "../src/lib/dates";
import { type ActiveTelegramPolicy, telegramPolicy } from "../src/lib/bot/config";
import { deliverTelegram, enqueueTelegram, TelegramDeliveryError } from "../src/lib/bot/delivery";
import { createBot } from "../src/lib/bot/handlers";
import { approveTelegramLink, claimTelegramLink, issueTelegramLink, revokeTelegramLinks } from "../src/lib/bot/links";
import { paymentSelection, reportTelegramPayment } from "../src/lib/bot/payment-claims";
import { rentalStatus, rentalStatusText } from "../src/lib/bot/rental-status";
import { runReminders } from "../src/lib/bot/reminders";
import { getApprovedSbpLink, isNspkLink, saveSbpLink } from "../src/lib/sbp";
import { databaseCommand, isolatedEnvironment } from "./local-runtime";

const directory = mkdtempSync(join(tmpdir(), "veliberi-telegram-"));
const env = isolatedEnvironment(join(directory, "telegram.db"));
const now = new Date("2026-12-17T11:00:00+03:00");
const operator = 7;
let sequence = 701;
let tariffId: number;
const tokenOf = (url: string) => new URL(url).searchParams.get("start")!;
const testPolicy = (chat: string, dailyLimit = 10): ActiveTelegramPolicy => ({
  mode: "test", allowedChats: new Set([chat]), adminChatId: chat, dailyLimit,
});

before(async () => {
  Object.assign(process.env, env);
  databaseCommand(env, "migrate");
  tariffId = (await db.tariff.create({
    data: { code: "week", name: "Неделя", price: 4000, periodDays: 7, unitText: "в неделю" },
  })).id;
});

beforeEach(async () => {
  await db.botMessage.deleteMany();
  await db.setting.deleteMany({ where: { key: { startsWith: "telegram.pause." } } });
});

after(async () => {
  await db.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

async function rental(kind: "new" | "import", openingDebt = 0, date = now) {
  const index = ++sequence;
  const bike = await db.bike.create({ data: { code: `VB-${index}`, lat: 55.6, lng: 37.5 } });
  const base = {
    bikeId: bike.id, tariffId, fullName: `Тестовый арендатор ${index}`, passport: `00 00 000${index}`,
    phone: "+7 000 000-00-01", telegramUsername: `fixture_${index}`, actorId: operator, by: "Оператор",
  };
  const result = kind === "new" ? await issueBike({ ...base, method: "cash", paidNow: false }, date)
    : await importRental({
      ...base, sourceNumber: `Б-${index}`, startAt: addDays(date, -30), nextChargeAt: addDays(date, 1),
      price: 3200, periodDays: 14, openingDebt, openingDueAt: null, paidFrom: null, paidThrough: null,
    }, date);
  const charge = await db.charge.findFirst({ where: { contractId: result.contractId } });
  return { ...result, chargeId: charge?.id ?? 0, username: base.telegramUsername };
}

async function connect(clientId: number, chat: string, date = now) {
  const link = await issueTelegramLink(clientId, operator, date);
  const code = await claimTelegramLink(tokenOf(link.url), chat, date);
  assert.ok(code);
  assert.equal(await approveTelegramLink(clientId, operator, code, date), true);
}

test("новый и перенесённый арендаторы проходят подтверждение с независимым кодом", async () => {
  for (const [i, kind] of (["new", "import"] as const).entries()) {
    const client = await rental(kind);
    const chat = String(31_001 + i);
    const issued = await issueTelegramLink(client.clientId, operator, now);
    assert.match(issued.url, /^https:\/\/t\.me\/veliberi_rent_bot\?start=[\w-]{43}$/);
    const token = tokenOf(issued.url);
    const attempts = await Promise.all([claimTelegramLink(token, chat, now), claimTelegramLink(token, chat, now)]);
    const code = attempts.find(Boolean);
    assert.ok(code);
    assert.equal(attempts.filter(Boolean).length, 1);
    assert.equal((await db.client.findUniqueOrThrow({ where: { id: client.clientId } })).telegramVerifiedAt, null);
    assert.equal(await approveTelegramLink(client.clientId, operator, code === "00000000" ? "11111111" : "00000000", now), false);
    assert.equal(await approveTelegramLink(client.clientId, operator, code, now), true);
    assert.equal(await claimTelegramLink(token, chat, now), null);
    assert.equal(await approveTelegramLink(client.clientId, operator, code, now), false);
    const audit = await db.telegramLinkEvent.findMany({ where: { clientId: client.clientId }, orderBy: { id: "asc" } });
    assert.deepEqual(audit.map(({ kind }) => kind), ["ISSUED", "CLAIMED", "LINKED"]);
    assert.equal(audit[2].actorId, operator);
    assert.equal(JSON.stringify(audit).includes(token), false);
    assert.equal((await db.telegramLink.findFirstOrThrow({ where: { clientId: client.clientId } })).approvalDigest, null);
  }
});

test("просроченная, отозванная и историческая ссылки отклоняются, чужой чат не переносится", async () => {
  const a = await rental("new");
  const b = await rental("import");
  const old = await issueTelegramLink(a.clientId, operator, now);
  const next = await issueTelegramLink(a.clientId, operator, now);
  assert.equal(await claimTelegramLink(tokenOf(old.url), "32001", now), null);
  assert.equal(await claimTelegramLink(tokenOf(next.url), "32001", new Date(+now + 30 * 60_000)), null);
  await connect(a.clientId, "32001");
  const other = await issueTelegramLink(b.clientId, operator, now);
  assert.equal(await claimTelegramLink(tokenOf(other.url), "32001", now), null);
  const legacy = await db.client.findUniqueOrThrow({ where: { id: b.clientId } });
  assert.equal(await claimTelegramLink(legacy.botLinkCode, "32002", now), null);
  await assert.rejects(issueTelegramLink(a.clientId, operator, now), /Отключите/);
  await revokeTelegramLinks(a.clientId, operator, true, now);
  assert.equal((await db.client.findUniqueOrThrow({ where: { id: a.clientId } })).telegramVerifiedAt, null);
  await connect(a.clientId, "32003");
  assert.equal(await reportTelegramPayment(testPolicy("32001"), "32001", { kind: "charge", chargeId: a.chargeId }, now), "unavailable");
});

test("grammY подавляет чужие чаты и группы, username не даёт доступ", async () => {
  const fixture = await rental("new", 0, addDays(new Date(), -2));
  const chat = 33001;
  const botInfo = { id: 33099, is_bot: true, first_name: "Bot", username: "veliberi_rent_bot" } as UserFromGetMe;
  const bot = createBot("33099:fixture", testPolicy(String(chat)), { botInfo });
  const sends: Array<{ method: string; payload: unknown }> = [];
  bot.api.config.use(async (_previous, method, payload) => {
    sends.push({ method, payload });
    return { ok: true, result: { message_id: 1 } } as never;
  });
  const update = (sender: number, text: string, type = "private", id = sender) => ({
    update_id: sends.length + 1,
    message: {
      date: 1, message_id: 1, text,
      chat: { id, type, first_name: "Fixture" },
      from: { id: sender, first_name: "Fixture", is_bot: false, username: fixture.username },
      entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }],
    },
  }) as Update;
  await bot.handleUpdate(update(chat + 1, "/id"));
  await bot.handleUpdate(update(chat, "/debt", "group", -33001));
  assert.equal(sends.length, 0);
  await bot.handleUpdate(update(chat, "/debt"));
  assert.match(JSON.stringify(sends.at(-1)?.payload), /Для подключения/);
  assert.equal((await db.client.findUniqueOrThrow({ where: { id: fixture.clientId } })).telegramChatId, null);
  await connect(fixture.clientId, String(chat));
  await bot.handleUpdate(update(chat, "/debt"));
  assert.match(JSON.stringify(sends.at(-1)?.payload), new RegExp(fixture.bikeCode));
  await bot.handleUpdate(update(chat, "/id"));
  assert.match(JSON.stringify(sends.at(-1)?.payload), /33001/);
});

test("долг и будущая оплата берутся из STAGE 02; заявление не проводит оплату", async () => {
  const fixture = await rental("import", 1600);
  const other = await rental("import", 700);
  const chat = "34001";
  await connect(fixture.clientId, chat);
  const policy = testPolicy(chat);
  const selector = { kind: "debt" as const, chargeId: fixture.chargeId };
  const initial = await rentalStatus(fixture.clientId, now);
  assert.equal(initial[0].debt, 1600);
  assert.equal(initial[0].periodDays, 14);
  assert.equal(+initial[0].next!.date, +startOfDay(addDays(now, 1)));
  assert.equal(await paymentSelection(chat, { ...selector, chargeId: other.chargeId }, now), null);
  assert.equal(await reportTelegramPayment(policy, chat, { ...selector, chargeId: other.chargeId }, now), "unavailable");
  const before = await db.payment.count();
  const reports = await Promise.all([reportTelegramPayment(policy, chat, selector, now), reportTelegramPayment(policy, chat, selector, now)]);
  assert.deepEqual(reports.sort(), ["new", "reported"]);
  assert.equal(await db.payment.count(), before);
  assert.equal(await db.paymentOperation.count({ where: { contractId: fixture.contractId } }), 0);
  assert.equal((await db.charge.findUniqueOrThrow({ where: { id: fixture.chargeId } })).paid, 0);
  assert.equal(await db.botMessage.count({ where: { kind: "admin_claim", status: "QUEUED" } }), 1);
  await recordPayment(fixture.chargeId, 600, "cash", "Оператор", now);
  assert.equal((await paymentSelection(chat, selector, now))?.amount, 1000);
  await recordPayment(fixture.chargeId, 1000, "cash", "Оператор", now);
  assert.equal((await rentalStatus(fixture.clientId, now))[0].debt, 0);
  assert.match(await rentalStatusText(fixture.clientId, now), /Просроченной задолженности нет/);
  assert.equal(await reportTelegramPayment(policy, chat, selector, now), "settled");
});

test("расписание использует МСК, дедупликацию по договору и не выдумывает возраст долга", async () => {
  const upcoming = await rental("new", 0, addDays(now, 1));
  const debt = await rental("import", 1800);
  await connect(upcoming.clientId, "35001");
  await connect(debt.clientId, "35002");
  const policy: ActiveTelegramPolicy = { mode: "live", allowedChats: new Set(["35001", "35002"]), adminChatId: null, dailyLimit: 20 };
  await runReminders(new Date("2026-12-17T09:59:59+03:00"), policy);
  assert.equal(await db.botMessage.count(), 0);
  await Promise.all([runReminders(now, policy), runReminders(now, policy)]);
  await db.$disconnect();
  await runReminders(now, policy);
  const rows = await db.botMessage.findMany({ orderBy: { kind: "asc" } });
  assert.deepEqual(rows.map(({ kind }) => kind), ["before", "overdue"]);
  assert.doesNotMatch(rows[1].text, /на \d+ д|пени/);
  const delivered: string[] = [];
  const send = async (id: string) => { delivered.push(id); return String(delivered.length); };
  await Promise.all([deliverTelegram(policy, send, now), deliverTelegram(policy, send, now)]);
  await deliverTelegram(policy, send, new Date(+now + 2000));
  await db.$disconnect();
  await deliverTelegram(policy, send, new Date(+now + 4000));
  assert.deepEqual(delivered.sort(), ["35001", "35002"]);
});

test("429 и недоступность повторяются по таймеру даже при достигнутом лимите; блокировка прекращает отправки", async () => {
  const fixture = await rental("new");
  const chat = "36001";
  await connect(fixture.clientId, chat);
  const policy = testPolicy(chat, 1);
  const message = { clientId: fixture.clientId, key: "attempt", kind: "test", text: "Синтетическое уведомление" };
  await enqueueTelegram(policy, message, now);
  let attempts = 0;
  const send = async () => {
    attempts++;
    throw new TelegramDeliveryError(attempts === 1 ? { kind: "retry", reason: "RATE_LIMITED", seconds: 40 }
      : attempts === 2 ? { kind: "retry", reason: "API_UNAVAILABLE" } : { kind: "blocked", reason: "CHAT_UNAVAILABLE" });
  };
  assert.equal((await deliverTelegram(policy, send, now))?.status, "RETRY");
  assert.equal(await deliverTelegram(policy, send, new Date(+now + 39_000)), null);
  assert.equal((await deliverTelegram(policy, send, new Date(+now + 40_000)))?.status, "RETRY");
  await db.$disconnect();
  assert.equal((await deliverTelegram(policy, send, new Date(+now + 100_000)))?.status, "BLOCKED");
  assert.equal(attempts, 3);
  assert.ok((await db.client.findUniqueOrThrow({ where: { id: fixture.clientId } })).telegramBlockedAt);
  assert.equal(await enqueueTelegram(policy, { ...message, key: "next" }, now), null);
});

test("после прерванной отправки, отзыва привязки и изменения суммы очередь не рассылает устаревшие сообщения", async () => {
  const fixture = await rental("import", 1500);
  const chat = "37001";
  await connect(fixture.clientId, chat);
  const policy = testPolicy(chat);
  const common = { clientId: fixture.clientId, kind: "manual_overdue", text: "Синтетический долг" };
  const row = await enqueueTelegram(policy, { ...common, key: "interrupted" }, now);
  await db.botMessage.update({ where: { id: row!.id }, data: { status: "SENDING", lastAttemptAt: now } });
  const later = new Date(+now + 121_000);
  const unexpected = async () => assert.fail("Отправка должна быть заблокирована");
  assert.equal(await deliverTelegram(policy, unexpected, later), null);
  assert.equal((await db.botMessage.findUniqueOrThrow({ where: { id: row!.id } })).status, "UNKNOWN");
  await enqueueTelegram(policy, { ...common, key: "balance", chargeId: fixture.chargeId, contractId: fixture.contractId, expectedBalance: 1500 }, later);
  await recordPayment(fixture.chargeId, 500, "cash", "Оператор", later);
  assert.equal((await deliverTelegram(policy, unexpected, later))?.status, "SKIPPED");
  await enqueueTelegram(policy, { ...common, key: "revoke" }, later);
  await revokeTelegramLinks(fixture.clientId, operator, true, later);
  assert.equal((await deliverTelegram(policy, unexpected, new Date(+later + 2000)))?.status, "SKIPPED");
});

test("тест ограничен одним чатом и включает только явно подтверждённую ссылку СБП", async () => {
  try {
    process.env.TELEGRAM_MODE = "test";
    assert.equal(telegramPolicy().mode, "off");
    process.env.TELEGRAM_TEST_CHAT_ID = "38001";
    process.env.TELEGRAM_ADMIN_CHAT_ID = "38002";
    assert.deepEqual(telegramPolicy(), testPolicy("38001"));
    const other = await rental("new");
    await connect(other.clientId, "38002");
    assert.equal(await enqueueTelegram(telegramPolicy(), { key: "other", clientId: other.clientId, kind: "test", text: "fixture" }, now), null);
    await saveSbpLink("https://qr.nspk.ru/fixture");
    assert.equal(await getApprovedSbpLink(), null);
    assert.equal(isNspkLink("https://evilnspk.ru/fixture"), false);
    process.env.TELEGRAM_SBP_APPROVED = "1";
    assert.equal(await getApprovedSbpLink(), "https://qr.nspk.ru/fixture");
  } finally { Object.assign(process.env, env); }
});
