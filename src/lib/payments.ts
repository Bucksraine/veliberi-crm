import { db } from "./db";
import { addDays, startOfDay } from "./dates";
import { rub } from "./money";
import { chargeState, DomainError, overdueDays, recordPayment } from "./billing";
import { isStationary, sendLockCommand } from "./gps";
import { getBotSettings } from "./bot/reminders";
import { sendToClient } from "./bot/send";

/**
 * Платёжный провайдер. Сейчас — тестовый банк: платёж подтверждается на странице-заглушке,
 * сохранённая карта списывается всегда успешно. Боевой провайдер (ЮKassa / T-Bank / CloudPayments)
 * реализует те же три метода: создать платёж со ссылкой на оплату, списать по сохранённой карте,
 * принять уведомление (webhook) о результате.
 */
export const PAYMENT_PROVIDER = { name: "Тестовый банк", demo: true };

async function chargeSavedCard(_token: string, _amount: number): Promise<{ ok: boolean; error?: string }> {
  return { ok: true };
}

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
    const last = await db.charge.findFirst({ where: { contractId: contract.id }, orderBy: { periodStart: "desc" }, select: { periodEnd: true } });
    if (last) nextDue = { date: last.periodEnd, amount: contract.price };
  }
  return { contract, open, debt, debtDays, payNow, payNowCharges, payingAhead: !dueNow.length, next, nextDue, blockAt, blockAfterDays: settings.blockAfterDays };
}

/** Распределение суммы по открытым начислениям всех договоров клиента — от старых к новым. */
export async function payClientDebt(clientId: number, amount: number, method: string, by: string) {
  const open = await db.charge.findMany({ where: { paidAt: null, contract: { clientId } }, orderBy: { dueAt: "asc" } });
  let left = amount;
  const touched = new Set<number>();
  for (const c of open) {
    if (left <= 0) break;
    const part = Math.min(left, c.amount - c.paid);
    if (part <= 0) continue;
    await recordPayment(c.id, part, method, by);
    left -= part;
    touched.add(c.contractId);
  }
  for (const contractId of touched) {
    const { bikeId } = await db.contract.findUniqueOrThrow({ where: { id: contractId }, select: { bikeId: true } });
    await syncLock(bikeId);
  }
  return amount - left;
}

/** Платёж из приложения на сумму «к оплате сейчас». Возвращает адрес страницы банка. */
export async function createPaymentIntent(clientId: number, method: "sbp" | "card" | "saved_card", saveCard: boolean) {
  const { payNow } = await courierAccount(clientId);
  if (payNow <= 0) throw new DomainError("Сейчас нечего оплачивать");
  const client = await db.client.findUniqueOrThrow({ where: { id: clientId } });
  if (method === "saved_card" && !client.cardToken) throw new DomainError("Сохранённой карты нет");
  const intent = await db.paymentIntent.create({ data: { clientId, amount: payNow, method, saveCard: method === "card" && saveCard } });
  if (method === "saved_card") {
    await confirmPaymentIntent(intent.id, clientId);
    return { id: intent.id, redirect: `/app/checkout/done?id=${intent.id}` };
  }
  return { id: intent.id, redirect: `/app/checkout?id=${intent.id}` };
}

/** Подтверждение от банка: проводим оплату по начислениям, при необходимости сохраняем карту. */
export async function confirmPaymentIntent(id: string, clientId: number) {
  const intent = await db.paymentIntent.findUnique({ where: { id } });
  if (!intent || intent.clientId !== clientId) throw new DomainError("Платёж не найден");
  if (intent.status === "SUCCEEDED") return intent;
  if (intent.status !== "PENDING") throw new DomainError("Платёж отменён");
  if (intent.method === "saved_card") {
    const client = await db.client.findUniqueOrThrow({ where: { id: clientId } });
    const res = await chargeSavedCard(client.cardToken ?? "", intent.amount);
    if (!res.ok) throw new DomainError(res.error ?? "Банк отклонил списание");
  }
  // Сумма могла измениться, пока курьер был на странице банка — проводим не больше открытого долга.
  const methodName = intent.method === "sbp" ? "sbp" : "card";
  await payClientDebt(clientId, intent.amount, methodName, "Приложение");
  if (intent.saveCard) {
    await db.client.update({ where: { id: clientId }, data: { cardToken: `demo_${intent.id}`, cardMask: "•••• 4242", autopay: true } });
  }
  return db.paymentIntent.update({ where: { id }, data: { status: "SUCCEEDED", paidAt: new Date() } });
}

export async function cancelPaymentIntent(id: string, clientId: number) {
  await db.paymentIntent.updateMany({ where: { id, clientId, status: "PENDING" }, data: { status: "CANCELED" } });
}

/**
 * Блокировка и разблокировка запуска по долгу.
 * Блокируем только стоящий велосипед — блокировка на ходу опасна для курьера.
 */
export async function syncLock(bikeId: number, now = new Date()) {
  const bike = await db.bike.findUniqueOrThrow({
    where: { id: bikeId },
    include: { contracts: { where: { status: "ACTIVE" }, select: { id: true, clientId: true } } },
  });
  const contract = bike.contracts[0];
  const s = await getBotSettings();
  const overdue = contract
    ? await db.charge.findMany({ where: { contractId: contract.id, paidAt: null, dueAt: { lt: startOfDay(now) } }, orderBy: { dueAt: "asc" } })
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
    await sendLockCommand(bike.code, false);
    await db.bike.update({ where: { id: bike.id }, data: { locked: false, lockedAt: null } });
    await db.bikeEvent.create({ data: { bikeId: bike.id, kind: "payment", text: "Долг погашен — запуск разблокирован", createdAt: now } });
    if (contract) await sendToClient({ clientId: contract.clientId, kind: "unlock", text: `Спасибо! <b>${bike.code}</b> снова доступен.`, now });
    return "unlocked";
  }
  return "ok";
}

export async function syncAllLocks(now = new Date()) {
  const bikes = await db.bike.findMany({ where: { OR: [{ status: "RENTED" }, { locked: true }] }, select: { id: true } });
  for (const b of bikes) await syncLock(b.id, now);
}

/** Автоплатёж: в день оплаты и при просрочке списываем с сохранённой карты, один раз в сутки. */
export async function runAutopay(now = new Date()) {
  const today = startOfDay(now);
  const clients = await db.client.findMany({
    where: { autopay: true, cardToken: { not: null }, contracts: { some: { charges: { some: { paidAt: null, dueAt: { lte: today } } } } } },
  });
  let paid = 0;
  for (const c of clients) {
    if (await db.paymentIntent.findFirst({ where: { clientId: c.id, method: "autopay", createdAt: { gte: today } } })) continue;
    const due = await db.charge.findMany({ where: { paidAt: null, dueAt: { lte: today }, contract: { clientId: c.id } } });
    const amount = due.reduce((s, ch) => s + ch.amount - ch.paid, 0);
    if (amount <= 0) continue;
    const intent = await db.paymentIntent.create({ data: { clientId: c.id, amount, method: "autopay" } });
    const res = await chargeSavedCard(c.cardToken!, amount);
    if (!res.ok) {
      await db.paymentIntent.update({ where: { id: intent.id }, data: { status: "CANCELED" } });
      await sendToClient({ clientId: c.id, kind: "autopay", text: `Не удалось списать ${rub(amount)} с карты ${c.cardMask ?? ""}. Оплатите в приложении.`, now });
      continue;
    }
    await payClientDebt(c.id, amount, "autopay", "Автоплатёж");
    await db.paymentIntent.update({ where: { id: intent.id }, data: { status: "SUCCEEDED", paidAt: now } });
    await sendToClient({ clientId: c.id, kind: "autopay", text: `Списали ${rub(amount)} с карты ${c.cardMask ?? ""} за аренду. Спасибо!`, now });
    paid++;
  }
  return paid;
}
