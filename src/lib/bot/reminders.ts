import { db } from "../db";
import { addDays, dayDiff, mskHour, startOfDay } from "../dates";
import { debtors, overdueDays } from "../billing";
import { adminDigestText, beforeText, dueText, overdueText, PAY_BUTTONS } from "./messages";
import { sendToAdmin, sendToClient } from "./send";
import { getSbp } from "../sbp";

export async function getBotSettings() {
  return db.botSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
}

/**
 * Плановые напоминания. Вызывается воркером раз в несколько минут; до часа рассылки ничего не делает.
 * Каждое правило срабатывает не чаще одного раза в день на начисление (проверка по журналу).
 */
export async function runReminders(now = new Date()) {
  const s = await getBotSettings();
  if (mskHour(now) < s.sendHour) return { sent: 0 };
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const sbpLink = (await getSbp()).link;
  let sent = 0;

  const alreadySentToday = async (chargeId: number, kind: string) =>
    !!(await db.botMessage.findFirst({ where: { chargeId, kind, createdAt: { gte: today } }, select: { id: true } }));

  // За день до оплаты и в день оплаты — только по действующим договорам.
  const upcoming = await db.charge.findMany({
    where: { paidAt: null, dueAt: { gte: today, lte: tomorrow }, contract: { status: "ACTIVE" } },
    include: { contract: { include: { client: true, bike: true, tariff: true } } },
  });
  for (const c of upcoming) {
    const left = c.amount - c.paid;
    const isTomorrow = dayDiff(now, c.dueAt) === 1;
    const kind = isTomorrow ? "before" : "due";
    if (isTomorrow ? !s.remindBefore : !s.remindOnDay) continue;
    if (await db.botMessage.findFirst({ where: { chargeId: c.id, kind }, select: { id: true } })) continue;
    const p = { name: c.contract.client.fullName, bike: c.contract.bike.code, amount: left, dueAt: c.dueAt, tariffCode: c.contract.tariff.code };
    await sendToClient({
      clientId: c.contract.clientId,
      chargeId: c.id,
      kind,
      text: isTomorrow ? beforeText(p) : dueText(p),
      buttons: PAY_BUTTONS(c.id, sbpLink),
      now,
    });
    sent++;
  }

  // Просрочка — одно сообщение в день на договор, с общей суммой долга.
  const debts = await debtors(now);
  if (s.remindOverdue) {
    for (const d of debts) {
      if (await alreadySentToday(d.oldestChargeId, "overdue")) continue;
      await sendToClient({
        clientId: d.clientId,
        chargeId: d.oldestChargeId,
        kind: "overdue",
        text: overdueText({ name: d.clientName, bike: d.bikeCode, debt: d.sum, days: d.days }),
        buttons: PAY_BUTTONS(d.oldestChargeId, sbpLink),
        now,
      });
      await db.bikeEvent.create({
        data: {
          bikeId: (await db.contract.findUniqueOrThrow({ where: { id: d.contractId }, select: { bikeId: true } })).bikeId,
          kind: "reminder",
          text: "Бот отправил напоминание об оплате",
          createdAt: now,
        },
      });
      sent++;
    }
  }

  // Сводка администратору — раз в день, если есть долги дольше порога.
  if (s.notifyAdmin) {
    const heavy = debts.filter((d) => d.days > s.adminDebtDays);
    const digestSent = await db.botMessage.findFirst({ where: { kind: "admin", createdAt: { gte: today } }, select: { id: true } });
    if (heavy.length && !digestSent) {
      await sendToAdmin(
        adminDigestText(
          s.adminDebtDays,
          heavy.map((d) => ({ name: d.clientName, bike: d.bikeCode, debt: d.sum, days: overdueDays(d.oldestDue, now) })),
        ),
        now,
      );
      sent++;
    }
  }
  return { sent };
}

/** Ручное напоминание из карточки велосипеда — по текущему долгу или ближайшему начислению. */
export async function remindNow(contractId: number, now = new Date()) {
  const contract = await db.contract.findUniqueOrThrow({
    where: { id: contractId },
    include: { client: true, bike: true, tariff: true },
  });
  const open = await db.charge.findMany({ where: { contractId, paidAt: null }, orderBy: { dueAt: "asc" } });
  if (!open.length) return null;
  const overdue = open.filter((c) => dayDiff(now, c.dueAt) < 0);
  const first = overdue[0] ?? open[0];
  const text = overdue.length
    ? overdueText({
        name: contract.client.fullName,
        bike: contract.bike.code,
        debt: overdue.reduce((s, c) => s + c.amount - c.paid, 0),
        days: overdueDays(first.dueAt, now),
      })
    : dayDiff(now, first.dueAt) === 0
      ? dueText({ name: contract.client.fullName, bike: contract.bike.code, amount: first.amount - first.paid, tariffCode: contract.tariff.code })
      : beforeText({ name: contract.client.fullName, bike: contract.bike.code, amount: first.amount - first.paid, dueAt: first.dueAt, tariffCode: contract.tariff.code });
  const msg = await sendToClient({ clientId: contract.clientId, chargeId: first.id, kind: "manual", text, buttons: PAY_BUTTONS(first.id, (await getSbp()).link), now });
  await db.bikeEvent.create({ data: { bikeId: contract.bikeId, kind: "reminder", text: "Бот отправил напоминание об оплате", createdAt: now } });
  return msg;
}
