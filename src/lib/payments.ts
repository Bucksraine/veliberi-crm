import { db } from "./db";
import { addDays, startOfDay } from "./dates";
import { rub } from "./money";
import { chargeState, DomainError, overdueDays, recordPayment } from "./billing";
import { isStationary, sendLockCommand } from "./gps";
import { getBotSettings } from "./bot/reminders";
import { sendToClient } from "./bot/send";
import { isDemo } from "./demo";

/**
 * Платёжный провайдер. Сейчас — тестовый банк: платёж и привязка карты подтверждаются на
 * странице-заглушке, списание по сохранённой карте всегда успешно. Боевой провайдер
 * (ЮKassa / T-Bank / CloudPayments) реализует то же: платёж со ссылкой на банк, привязку карты
 * (токен), списание по токену и уведомление (webhook) о результате.
 */
export const PAYMENT_PROVIDER = { name: "Тестовый банк", demo: true };

function requireDemoBank() {
  if (!isDemo()) throw new DomainError("Тестовый банк недоступен");
}

async function chargeByToken(_token: string, _amount: number): Promise<{ ok: boolean; error?: string }> {
  requireDemoBank();
  return { ok: true };
}

/** Тестовые карты для привязки в демо — вместо ввода номера карты. */
export const DEMO_CARDS = [
  { brand: "visa", last4: "4242", expMonth: 12, expYear: 2028 },
  { brand: "mastercard", last4: "4444", expMonth: 8, expYear: 2029 },
  { brand: "mir", last4: "2201", expMonth: 3, expYear: 2030 },
] as const;

export type Account = Awaited<ReturnType<typeof courierAccount>>;

/** Всё, что видит курьер на главном экране: аренда, байк, долг, следующий платёж, блокировка. */
export async function courierAccount(clientId: number, now = new Date()) {
  const [contract, open, settings] = await Promise.all([
    db.contract.findFirst({
      where: { clientId, status: "ACTIVE" },
      include: { bike: { include: { bikeModel: true } }, tariff: true },
      orderBy: { startAt: "desc" },
    }),
    db.charge.findMany({
      where: { paidAt: null, contract: { clientId } },
      include: { contract: { include: { bike: true } } },
      orderBy: { dueAt: "asc" },
    }),
    getBotSettings(),
  ]);
  const overdue = open.filter((c) => chargeState(c, now) === "overdue");
  const debt = overdue.reduce((s, c) => s + c.amount - c.paid, 0);
  const debtDays = overdue.length ? overdueDays(overdue[0].dueAt, now) : 0;
  const next = open.find((c) => chargeState(c, now) !== "overdue") ?? null;
  // К оплате сейчас — всё со сроком по сегодня включительно. Если долга нет — можно оплатить ближайший период заранее.
  const dueNow = open.filter((c) => startOfDay(c.dueAt) <= startOfDay(now));
  const payNowCharges = dueNow.length ? dueNow : next ? [next] : [];
  const payNow = payNowCharges.reduce((s, c) => s + c.amount - c.paid, 0);
  // Блокировка наступает в начале дня, когда просрочка достигает порога.
  const blockAt = overdue.length ? addDays(startOfDay(overdue[0].dueAt), settings.blockAfterDays) : null;
  // Следующий платёж: начисление создаётся за день до срока, поэтому дату считаем по последнему периоду договора.
  let nextDue: { date: Date; amount: number } | null = next ? { date: next.dueAt, amount: next.amount - next.paid } : null;
  if (!nextDue && contract) {
    const last = await db.charge.findFirst({ where: { contractId: contract.id, kind: "RENT" }, orderBy: { periodStart: "desc" }, select: { periodEnd: true } });
    if (last) nextDue = { date: last.periodEnd, amount: contract.price };
  }
  return { contract, open, debt, debtDays, payNow, payNowCharges, payingAhead: !dueNow.length, next, nextDue, blockAt, blockAfterDays: settings.blockAfterDays };
}

export async function clientCards(clientId: number) {
  return db.paymentCard.findMany({ where: { clientId }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] });
}

/** Распределение суммы по открытым начислениям всех договоров клиента — от старых к новым. */
export async function payClientDebt(clientId: number, amount: number, method: string, by: string) {
  requireDemoBank();
  const open = await db.charge.findMany({ where: { paidAt: null, contract: { clientId },
    ...(method === "autopay" ? { kind: { not: "PENALTY" } } : {}),
  }, orderBy: { dueAt: "asc" } });
  let left = amount;
  const touched = new Set<number>();
  for (const c of open) {
    if (left <= 0) break;
    const part = Math.min(left, c.amount - c.paid);
    if (part <= 0) continue;
    await recordPayment(c.id, part, method, by, undefined, { demo: true });
    left -= part;
    touched.add(c.contractId);
  }
  for (const contractId of touched) {
    const { bikeId } = await db.contract.findUniqueOrThrow({ where: { id: contractId }, select: { bikeId: true } });
    await syncLock(bikeId);
  }
  return amount - left;
}

/**
 * Оплата из приложения на сумму «к оплате сейчас».
 * Сохранённой картой — списываем сразу; по СБП — уводим на страницу банка.
 */
export async function createPaymentIntent(clientId: number, pay: { method: "sbp" } | { method: "card"; cardId: number }) {
  requireDemoBank();
  const { payNow } = await courierAccount(clientId);
  if (payNow <= 0) throw new DomainError("Сейчас нечего оплачивать");
  if (pay.method === "card") {
    const card = await db.paymentCard.findFirst({ where: { id: pay.cardId, clientId } });
    if (!card) throw new DomainError("Карта не найдена");
    const intent = await db.paymentIntent.create({ data: { clientId, amount: payNow, method: "card", cardId: card.id } });
    await confirmPaymentIntent(intent.id, clientId);
    return { id: intent.id, redirect: `/app/checkout/done?id=${intent.id}` };
  }
  const intent = await db.paymentIntent.create({ data: { clientId, amount: payNow, method: "sbp" } });
  return { id: intent.id, redirect: `/app/checkout?id=${intent.id}` };
}

/** Привязка новой карты: страница банка, после подтверждения — карта в списке курьера. */
export async function createBindIntent(clientId: number, returnTo: string) {
  requireDemoBank();
  const safeReturn = returnTo.startsWith("/app") ? returnTo : "/app/pay";
  const intent = await db.paymentIntent.create({ data: { clientId, amount: 0, method: "bind", returnTo: safeReturn } });
  return { id: intent.id, redirect: `/app/checkout?id=${intent.id}` };
}

/** Подтверждение от банка. Для оплаты — проводим по начислениям; для привязки — сохраняем карту. */
export async function confirmPaymentIntent(id: string, clientId: number, demoCardIndex = 0) {
  requireDemoBank();
  const intent = await db.paymentIntent.findUnique({ where: { id } });
  if (!intent || intent.clientId !== clientId) throw new DomainError("Платёж не найден");
  if (intent.status === "SUCCEEDED") return intent;
  if (intent.status !== "PENDING") throw new DomainError("Операция отменена");

  if (intent.method === "bind") {
    const demo = DEMO_CARDS[demoCardIndex] ?? DEMO_CARDS[0];
    const hasCards = (await db.paymentCard.count({ where: { clientId } })) > 0;
    const card = await db.paymentCard.create({
      data: { clientId, token: `demo_${intent.id}`, brand: demo.brand, last4: demo.last4, expMonth: demo.expMonth, expYear: demo.expYear, isDefault: !hasCards },
    });
    return db.paymentIntent.update({ where: { id }, data: { status: "SUCCEEDED", paidAt: new Date(), cardId: card.id } });
  }

  if (intent.method === "card") {
    const card = await db.paymentCard.findFirst({ where: { id: intent.cardId ?? 0, clientId } });
    if (!card) throw new DomainError("Карта не найдена");
    const res = await chargeByToken(card.token, intent.amount);
    if (!res.ok) {
      await db.paymentIntent.update({ where: { id }, data: { status: "CANCELED" } });
      throw new DomainError(res.error ?? "Банк отклонил списание. Попробуйте другую карту или СБП.");
    }
  }
  // Сумма могла измениться, пока курьер был на странице банка — проводим не больше открытого долга.
  await payClientDebt(clientId, intent.amount, intent.method === "sbp" ? "sbp" : "card", "Приложение");
  return db.paymentIntent.update({ where: { id }, data: { status: "SUCCEEDED", paidAt: new Date() } });
}

export async function cancelPaymentIntent(id: string, clientId: number) {
  requireDemoBank();
  const intent = await db.paymentIntent.findFirst({ where: { id, clientId } });
  await db.paymentIntent.updateMany({ where: { id, clientId, status: "PENDING" }, data: { status: "CANCELED" } });
  return intent?.method === "bind" ? intent.returnTo : "/app/pay";
}

export async function setDefaultCard(clientId: number, cardId: number) {
  requireDemoBank();
  const card = await db.paymentCard.findFirst({ where: { id: cardId, clientId } });
  if (!card) throw new DomainError("Карта не найдена");
  await db.$transaction([
    db.paymentCard.updateMany({ where: { clientId }, data: { isDefault: false } }),
    db.paymentCard.update({ where: { id: cardId }, data: { isDefault: true } }),
  ]);
}

/** Удаление карты. Основной становится следующая; без карт автоплатёж выключается. */
export async function removeCard(clientId: number, cardId: number) {
  requireDemoBank();
  const card = await db.paymentCard.findFirst({ where: { id: cardId, clientId } });
  if (!card) throw new DomainError("Карта не найдена");
  await db.paymentCard.delete({ where: { id: cardId } });
  const rest = await clientCards(clientId);
  if (!rest.length) await db.client.update({ where: { id: clientId }, data: { autopay: false } });
  else if (card.isDefault) await db.paymentCard.update({ where: { id: rest[0].id }, data: { isDefault: true } });
}

/**
 * Блокировка и разблокировка запуска по долгу.
 * Блокируем только стоящий велосипед — блокировка на ходу опасна для курьера.
 */
export async function syncLock(bikeId: number, now = new Date()) {
  if (!isDemo()) return "disabled";
  const bike = await db.bike.findUniqueOrThrow({
    where: { id: bikeId },
    include: { contracts: { where: { status: "ACTIVE" }, select: { id: true, clientId: true } } },
  });
  const contract = bike.contracts[0];
  const s = await getBotSettings();
  const overdue = contract
    ? await db.charge.findMany({ where: { contractId: contract.id, kind: { not: "PENALTY" }, paidAt: null, dueAt: { lt: startOfDay(now) } }, orderBy: { dueAt: "asc" } })
    : [];
  const days = overdue.length ? overdueDays(overdue[0].dueAt, now) : 0;
  const shouldLock = !!contract && days >= s.blockAfterDays;

  if (shouldLock && !bike.locked) {
    if (!(await isStationary(bike.id, now))) return "waiting";
    if (!(await sendLockCommand(bike.code, true))) return "failed";
    await db.bike.update({ where: { id: bike.id }, data: { locked: true, lockedAt: now } });
    const sum = overdue.reduce((t, c) => t + c.amount - c.paid, 0);
    await db.bikeEvent.create({ data: { bikeId: bike.id, kind: "overdue", text: `Запуск заблокирован за долг ${rub(sum)}`, createdAt: now } });
    await sendToClient({
      clientId: contract.clientId,
      kind: "lock",
      text: `Запуск <b>${bike.code}</b> заблокирован: долг ${rub(sum)}. Оплатите в приложении — велосипед разблокируется сразу.`,
      now,
    });
    return "locked";
  }
  if (!shouldLock && bike.locked) {
    if (!(await sendLockCommand(bike.code, false))) return "failed";
    await db.bike.update({ where: { id: bike.id }, data: { locked: false, lockedAt: null } });
    await db.bikeEvent.create({ data: { bikeId: bike.id, kind: "payment", text: "Долг погашен — запуск разблокирован", createdAt: now } });
    if (contract) await sendToClient({ clientId: contract.clientId, kind: "unlock", text: `Спасибо! <b>${bike.code}</b> снова доступен.`, now });
    return "unlocked";
  }
  return "ok";
}

export async function syncAllLocks(now = new Date()) {
  if (!isDemo()) return;
  const bikes = await db.bike.findMany({ where: { OR: [{ status: "RENTED" }, { locked: true }] }, select: { id: true } });
  for (const b of bikes) await syncLock(b.id, now);
}

/** Автоплатёж: в день оплаты и при просрочке списываем с основной карты, один раз в сутки. */
export async function runAutopay(now = new Date()) {
  if (!isDemo()) return 0;
  const today = startOfDay(now);
  const autoCharge = { kind: { not: "PENALTY" }, paidAt: null, dueAt: { lte: today } };
  const clients = await db.client.findMany({
    where: { autopay: true, cards: { some: { isDefault: true } }, contracts: { some: { charges: { some: autoCharge } } } },
    include: { cards: { where: { isDefault: true } } },
  });
  let paid = 0;
  for (const c of clients) {
    if (await db.paymentIntent.findFirst({ where: { clientId: c.id, method: "autopay", createdAt: { gte: today } } })) continue;
    const card = c.cards[0];
    const due = await db.charge.findMany({ where: { ...autoCharge, contract: { clientId: c.id } } });
    const amount = due.reduce((s, ch) => s + ch.amount - ch.paid, 0);
    if (amount <= 0) continue;
    const intent = await db.paymentIntent.create({ data: { clientId: c.id, amount, method: "autopay", cardId: card.id } });
    const res = await chargeByToken(card.token, amount);
    if (!res.ok) {
      await db.paymentIntent.update({ where: { id: intent.id }, data: { status: "CANCELED" } });
      await sendToClient({ clientId: c.id, kind: "autopay", text: `Не удалось списать ${rub(amount)} с карты •••• ${card.last4}. Оплатите в приложении.`, now });
      continue;
    }
    await payClientDebt(c.id, amount, "autopay", "Автоплатёж");
    await db.paymentIntent.update({ where: { id: intent.id }, data: { status: "SUCCEEDED", paidAt: now } });
    await sendToClient({ clientId: c.id, kind: "autopay", text: `Списали ${rub(amount)} с карты •••• ${card.last4} за аренду. Спасибо!`, now });
    paid++;
  }
  return paid;
}
