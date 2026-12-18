import { db } from "../db";
import { addDays, mskDateInput, mskHour, startOfDay } from "../dates";
import { debtors } from "../billing";
import { beforeText, dueText, overdueText, paymentButtons } from "./messages";
import { enqueueTelegram } from "./delivery";
import { clientChatAllowed, telegramPolicy, type TelegramPolicy } from "./config";
import { getApprovedSbpLink } from "../sbp";
import { balanceOf, balanceParts, isDebt, isPayable, outstanding } from "../balance";

export function getBotSettings() {
  return db.botSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
}

export async function runReminders(now = new Date(), policy: TelegramPolicy = telegramPolicy()) {
  if (policy.mode === "off") return;
  const settings = await getBotSettings();
  if (mskHour(now) < settings.sendHour) return;
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const day = mskDateInput(today);
  const sbpLink = await getApprovedSbpLink();
  const debts = await debtors(now);
  const debtContracts = new Set(settings.remindOverdue ? debts.map((row) => row.contractId) : []);
  const upcoming = settings.remindBefore || settings.remindOnDay ? await db.charge.findMany({
    where: { kind: "RENT", paidAt: null, dueAt: { gte: today, lte: tomorrow }, contract: { status: "ACTIVE" } },
    include: { contract: { include: {
      bike: true, rentalImport: { select: { paidThrough: true } },
      charges: { where: { kind: "RENT", periodEnd: tomorrow, paidAt: { not: null } }, take: 1, select: { id: true } },
    } } }, orderBy: [{ dueAt: "asc" }, { id: "asc" }],
  }) : [];
  type UpcomingCharge = typeof upcoming[number];
  const paidPeriodEnds = (charge: UpcomingCharge) => {
    const paidThrough = charge.contract.rentalImport?.paidThrough;
    return charge.contract.charges.length > 0 || !!paidThrough && +addDays(paidThrough, 1) === +tomorrow;
  };
  const renewals = new Map(upcoming
    .filter((charge) => !!outstanding(charge) && +charge.dueAt === +tomorrow && paidPeriodEnds(charge))
    .map((charge) => [charge.contractId, charge]));

  const onDay = new Map<number, number>();
  if (debtContracts.size) {
    const regular = await db.charge.findMany({
      where: { contractId: { in: [...debtContracts] }, kind: "RENT", paidAt: null, dueAt: today },
      select: { contractId: true, amount: true, paid: true },
    });
    for (const charge of regular) onDay.set(charge.contractId, (onDay.get(charge.contractId) ?? 0) + outstanding(charge));
  }
  if (settings.remindOverdue) for (const debt of debts) {
    const next = settings.remindBefore ? renewals.get(debt.contractId) : undefined;
    const todayRent = onDay.get(debt.contractId) ?? 0;
    const balance = { ...debt.balance, rent: debt.balance.rent + todayRent, total: debt.balance.total + todayRent };
    const overview = overdueText({ bike: debt.bikeCode, debt: balance.total, days: debt.hasUndatedOpeningDebt ? undefined : debt.days, balance });
    const nextNotice = next ? beforeText({ bike: debt.bikeCode, amount: outstanding(next), dueAt: next.dueAt, paidPeriodEnds: true }) : "";
    await enqueueTelegram(policy, {
      key: `schedule:${debt.contractId}:${day}`, clientId: debt.clientId, contractId: debt.contractId,
      chargeId: debt.oldestChargeId, kind: "overdue", expectedBalance: balance.total,
      expectedBalanceParts: balanceParts(balance),
      renewal: next ? { id: next.id, balance: outstanding(next) } : undefined,
      text: nextNotice ? `${overview}\n${nextNotice}` : overview,
      buttons: paymentButtons(debt.oldestChargeId, "debt", sbpLink),
    }, now);
  }

  for (const charge of upcoming) {
    if (debtContracts.has(charge.contractId)) continue;
    const before = +charge.dueAt === +tomorrow;
    if (before ? !settings.remindBefore : !settings.remindOnDay) continue;
    const amount = outstanding(charge);
    if (!amount) continue;
    const text = { bike: charge.contract.bike.code, amount, dueAt: charge.dueAt, paidPeriodEnds: paidPeriodEnds(charge) };
    await enqueueTelegram(policy, {
      key: `schedule:${charge.contractId}:${day}`, clientId: charge.contract.clientId,
      contractId: charge.contractId, chargeId: charge.id, kind: before ? "before" : "due", expectedBalance: amount,
      text: before ? beforeText(text) : dueText(text), buttons: paymentButtons(charge.id, "charge", sbpLink),
    }, now);
  }

  if (settings.notifyAdmin) {
    const count = debts.filter((debt) => !debt.hasUndatedOpeningDebt && debt.days > settings.adminDebtDays).length;
    if (count) await enqueueTelegram(policy, {
      key: `admin-digest:${day}`, kind: "admin_digest",
      text: `По данным CRM на момент формирования у ${count} договоров просрочка больше ${settings.adminDebtDays} дн. Подробности в разделе «Оплаты».`,
    }, now);
  }
}

export async function remindNow(contractId: number, now = new Date(), policy: TelegramPolicy = telegramPolicy()) {
  const contract = await db.contract.findUniqueOrThrow({
    where: { id: contractId },
    include: { bike: true, client: true, rentalImport: true, charges: { where: { paidAt: null }, orderBy: [{ dueAt: "asc" }, { id: "asc" }] } },
  });
  const overdue = contract.charges.filter((c) => isDebt(c, now));
  const first = overdue[0] ?? contract.charges.find((c) => outstanding(c));
  if (!first) return { status: "NO_BALANCE" };
  if (policy.mode === "off" || !contract.client.telegramVerifiedAt || contract.client.telegramBlockedAt ||
      !clientChatAllowed(policy, contract.client.telegramChatId)) return { status: "UNAVAILABLE" };
  const breakdown = overdue.length ? balanceOf(contract.charges.filter((c) => isPayable(c, now))) : null;
  const expectedBalance = breakdown?.total ?? outstanding(first);
  const bike = contract.bike.code;
  const unknownAge = overdue.some((c) => c.kind === "OPENING_BALANCE" && !contract.rentalImport?.openingDueAt);
  const text = breakdown
    ? overdueText({ bike, debt: expectedBalance, balance: breakdown, days: unknownAge ? undefined : Math.max(0, Math.round((+startOfDay(now) - +first.dueAt) / 86_400_000)) })
    : `Ближайшая оплата аренды ${bike} — ${first.dueAt.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })}, ${new Intl.NumberFormat("ru-RU").format(expectedBalance)} ₽.`;
  return (await enqueueTelegram(policy, {
    key: `manual:${contract.id}:${mskDateInput(now)}`, kind: overdue.length ? "manual_overdue" : "manual",
    clientId: contract.clientId, contractId: contract.id, chargeId: first.id, expectedBalance, text,
    expectedBalanceParts: breakdown ? balanceParts(breakdown) : undefined,
    buttons: paymentButtons(first.id, overdue.length ? "debt" : "charge", await getApprovedSbpLink()),
  }, now)) ?? { status: "UNAVAILABLE" };
}
