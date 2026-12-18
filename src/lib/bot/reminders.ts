import { db } from "../db";
import { addDays, mskDateInput, mskHour, startOfDay } from "../dates";
import { debtors } from "../billing";
import { beforeText, dueText, overdueText, paymentButtons } from "./messages";
import { enqueueTelegram } from "./delivery";
import { clientChatAllowed, telegramPolicy, type TelegramPolicy } from "./config";
import { getApprovedSbpLink } from "../sbp";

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

  if (settings.remindOverdue) for (const debt of debts) {
    await enqueueTelegram(policy, {
      key: `schedule:${debt.contractId}:${day}`, clientId: debt.clientId, contractId: debt.contractId,
      chargeId: debt.oldestChargeId, kind: "overdue", expectedBalance: debt.sum,
      text: overdueText({ bike: debt.bikeCode, debt: debt.sum, days: debt.hasUndatedOpeningDebt ? undefined : debt.days }),
      buttons: paymentButtons(debt.oldestChargeId, "debt", sbpLink),
    }, now);
  }

  if (settings.remindBefore || settings.remindOnDay) {
    const upcoming = await db.charge.findMany({
      where: { kind: "RENT", paidAt: null, dueAt: { gte: today, lte: tomorrow }, contract: { status: "ACTIVE" } },
      include: { contract: { include: { bike: true } } }, orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    });
    for (const charge of upcoming) {
      if (debtContracts.has(charge.contractId)) continue;
      const before = +charge.dueAt === +tomorrow;
      if (before ? !settings.remindBefore : !settings.remindOnDay) continue;
      const amount = charge.amount - charge.paid;
      if (amount <= 0) continue;
      const text = { bike: charge.contract.bike.code, amount, dueAt: charge.dueAt };
      await enqueueTelegram(policy, {
        key: `schedule:${charge.contractId}:${day}`, clientId: charge.contract.clientId,
        contractId: charge.contractId, chargeId: charge.id, kind: before ? "before" : "due", expectedBalance: amount,
        text: before ? beforeText(text) : dueText(text), buttons: paymentButtons(charge.id, "charge", sbpLink),
      }, now);
    }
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
  const overdue = contract.charges.filter((c) => c.dueAt < startOfDay(now) && c.paid < c.amount);
  const first = overdue[0] ?? contract.charges.find((c) => c.paid < c.amount);
  if (!first) return { status: "NO_BALANCE" };
  if (policy.mode === "off" || !contract.client.telegramVerifiedAt || contract.client.telegramBlockedAt ||
      !clientChatAllowed(policy, contract.client.telegramChatId)) return { status: "UNAVAILABLE" };
  const expectedBalance = overdue.length ? overdue.reduce((sum, c) => sum + c.amount - c.paid, 0) : first.amount - first.paid;
  const bike = contract.bike.code;
  const unknownAge = overdue.some((c) => c.kind === "OPENING_BALANCE" && !contract.rentalImport?.openingDueAt);
  const text = overdue.length
    ? overdueText({ bike, debt: expectedBalance, days: unknownAge ? undefined : Math.round((+startOfDay(now) - +first.dueAt) / 86_400_000) })
    : `Ближайшая оплата аренды ${bike} — ${first.dueAt.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })}, ${new Intl.NumberFormat("ru-RU").format(expectedBalance)} ₽.`;
  return (await enqueueTelegram(policy, {
    key: `manual:${contract.id}:${mskDateInput(now)}`, kind: overdue.length ? "manual_overdue" : "manual",
    clientId: contract.clientId, contractId: contract.id, chargeId: first.id, expectedBalance, text,
    buttons: paymentButtons(first.id, overdue.length ? "debt" : "charge", await getApprovedSbpLink()),
  }, now)) ?? { status: "UNAVAILABLE" };
}
