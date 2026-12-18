import "server-only";
import { db } from "./db";
import { addDays, startOfDay } from "./dates";
import { debtors } from "./billing";
import { balanceOf, debtWhere, isDebt } from "./balance";

async function rentedAt(t: Date) {
  return db.contract.count({
    where: { startAt: { lte: t }, OR: [{ closedAt: null }, { closedAt: { gt: t } }] },
  });
}

/** Число должников на момент `t` — по платежам, проведённым до этого момента. */
async function debtorsAt(t: Date) {
  const charges = await db.charge.findMany({
    where: {
      AND: [
        debtWhere(t),
        { OR: [{ paidAt: null }, { paidAt: { gt: t } }] },
        { OR: [{ kind: "RENT" }, { kind: { in: ["OPENING_BALANCE", "PENALTY"] }, createdAt: { lte: t } }] },
      ],
    },
    select: { amount: true, contract: { select: { clientId: true } },
      payments: { where: { paidAt: { lte: t } }, select: { amount: true } },
      penalty: { select: { originalAmount: true, corrections: {
        where: { createdAt: { lte: t } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { after: true },
      } } },
    },
  });
  const clients = new Set<number>();
  for (const c of charges) {
    const amount = c.penalty?.corrections[0]?.after ?? c.penalty?.originalAmount ?? c.amount;
    if (c.payments.reduce((s, p) => s + p.amount, 0) < amount) clients.add(c.contract.clientId);
  }
  return clients.size;
}

async function paymentsSum(from: Date, to: Date) {
  const r = await db.payment.aggregate({ where: { paidAt: { gte: from, lt: to } }, _sum: { amount: true } });
  return r._sum.amount ?? 0;
}

export function pctChange(cur: number, prev: number): number {
  if (!prev) return cur ? 100 : 0;
  return Math.round(((cur - prev) / prev) * 100);
}

export async function overviewKpis(now = new Date()) {
  const weekAgo = addDays(now, -7);
  const [rented, stock, totalBikes, rentedThen, bikesThen, debts, debtorsThen, payWeek, payPrev] = await Promise.all([
    db.bike.count({ where: { status: "RENTED" } }),
    db.bike.count({ where: { status: "STOCK" } }),
    db.bike.count(),
    rentedAt(weekAgo),
    db.bike.count({ where: { createdAt: { lte: weekAgo } } }),
    debtors(now),
    debtorsAt(weekAgo),
    paymentsSum(addDays(now, -7), now),
    paymentsSum(addDays(now, -14), addDays(now, -7)),
  ]);
  const debtorClients = new Set(debts.map((d) => d.clientId)).size;
  return {
    rented: { value: rented, delta: rented - rentedThen },
    stock: { value: stock, delta: stock - Math.max(0, bikesThen - rentedThen) },
    totalBikes,
    debtors: { value: debtorClients, delta: debtorClients - debtorsThen },
    payments: { value: payWeek, delta: pctChange(payWeek, payPrev) },
    debts,
  };
}

/** Поступления по дням за последние `days` московских дней, включая сегодня. */
export async function dailyPayments(days = 14, now = new Date()) {
  const from = addDays(startOfDay(now), -(days - 1));
  const payments = await db.payment.findMany({ where: { paidAt: { gte: from } }, select: { amount: true, paidAt: true } });
  const buckets = Array.from({ length: days }, (_, i) => ({ day: addDays(from, i), sum: 0 }));
  for (const p of payments) {
    const i = Math.floor((startOfDay(p.paidAt).getTime() - from.getTime()) / 86_400_000);
    if (i >= 0 && i < days) buckets[i].sum += p.amount;
  }
  return buckets;
}

export async function paymentsOverview(now = new Date()) {
  const [bars, prev] = await Promise.all([dailyPayments(14, now), paymentsSum(addDays(startOfDay(now), -27), addDays(startOfDay(now), -13))]);
  const total = bars.reduce((s, b) => s + b.sum, 0);
  // Ожидается на этой неделе: всё неоплаченное со сроком до конца недели (вкл. просрочку).
  const today = startOfDay(now);
  const dow = (new Date(today.getTime() + 3 * 3600_000).getUTCDay() + 6) % 7; // пн = 0
  const weekEnd = addDays(today, 7 - dow);
  const open = await db.charge.findMany({ where: { paidAt: null, dueAt: { lt: weekEnd } }, select: { amount: true, paid: true, dueAt: true, kind: true } });
  const expected = balanceOf(open).total;
  const overdue = balanceOf(open.filter((c) => isDebt(c, now))).total;
  return { bars, total, delta: pctChange(total, prev), expected, overdue, overdueShare: expected ? Math.round((overdue / expected) * 100) : 0 };
}

export async function botStats(now = new Date()) {
  const weekAgo = addDays(now, -7);
  const [reminders, activeClients, linkedClients, reminded] = await Promise.all([
    db.botMessage.count({ where: { direction: "out", status: "SENT", kind: { in: ["before", "due", "overdue", "manual", "manual_overdue"] }, deliveredAt: { gte: weekAgo } } }),
    db.client.count({ where: { contracts: { some: { status: "ACTIVE" } } } }),
    db.client.count({ where: { contracts: { some: { status: "ACTIVE" } }, telegramVerifiedAt: { not: null }, telegramBlockedAt: null } }),
    // Начисления со сроком за 30 дней, по которым бот писал: доля закрытых.
    db.charge.findMany({
      where: { dueAt: { gte: addDays(now, -30), lte: now }, amount: { gt: 0 },
        botMessages: { some: { status: "SENT", deliveredAt: { not: null } } } },
      select: {
        paidAt: true,
        payments: { orderBy: { paidAt: "desc" }, take: 1, select: { paidAt: true } },
        botMessages: { where: { status: "SENT", deliveredAt: { not: null } }, orderBy: { deliveredAt: "asc" }, take: 1, select: { deliveredAt: true } },
      },
    }),
  ]);
  const paidShare = reminded.length ? Math.round((reminded.filter((c) =>
    c.paidAt && c.payments[0] && c.botMessages[0]?.deliveredAt && c.payments[0].paidAt >= c.botMessages[0].deliveredAt).length / reminded.length) * 100) : 0;
  return { reminders, paidShare, linkedClients, activeClients };
}
