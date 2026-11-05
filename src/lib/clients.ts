import "server-only";
import { db } from "./db";
import { chargeState, overdueDays } from "./billing";
import { dayDiff, fmtDayMonth } from "./dates";
import { rub } from "./money";

export type PayStatus = { text: string; tone: "ok" | "debt" | "soon" | "grey"; debt: number; days: number };

type OpenCharge = { amount: number; paid: number; dueAt: Date };

/** Статус оплаты клиента по всем его открытым начислениям — единый для таблиц и карточек. */
export function payStatus(open: OpenCharge[], hasActive: boolean, now = new Date()): PayStatus {
  const overdue = open.filter((c) => chargeState(c, now) === "overdue");
  if (overdue.length) {
    const debt = overdue.reduce((s, c) => s + c.amount - c.paid, 0);
    const oldest = overdue.reduce((a, c) => (c.dueAt < a ? c.dueAt : a), overdue[0].dueAt);
    return { text: `Долг ${rub(debt)}`, tone: "debt", debt, days: overdueDays(oldest, now) };
  }
  if (!hasActive) return { text: "Договор закрыт", tone: "grey", debt: 0, days: 0 };
  const next = open.filter((c) => c.paid < c.amount).sort((a, b) => +a.dueAt - +b.dueAt)[0];
  if (next) {
    const d = dayDiff(now, next.dueAt);
    if (d === 0) return { text: "Оплата сегодня", tone: "soon", debt: 0, days: 0 };
    if (d === 1) return { text: "Оплата завтра", tone: "soon", debt: 0, days: 0 };
    if (d === 2) return { text: "Оплата послезавтра", tone: "soon", debt: 0, days: 0 };
  }
  return { text: "Оплачено", tone: "ok", debt: 0, days: 0 };
}

export async function clientRows(now = new Date()) {
  const clients = await db.client.findMany({
    include: {
      contracts: {
        orderBy: { startAt: "desc" },
        include: { bike: true, tariff: true, charges: { where: { paidAt: null } } },
      },
      requests: { where: { status: "NEW" }, include: { point: true, tariff: true }, take: 1 },
    },
    orderBy: { fullName: "asc" },
  });
  return clients.map((c) => {
    const active = c.contracts.find((k) => k.status === "ACTIVE");
    const shown = active ?? c.contracts[0];
    const open = c.contracts.flatMap((k) => k.charges);
    let status = payStatus(open, !!active, now);
    // Зарегистрировался в приложении и ещё не брал велосипед.
    if (!c.contracts.length) {
      const req = c.requests[0];
      status = req
        ? { text: `Заявка · ${req.point.name.replace(/^Велибери ·\s*/, "")}`, tone: "soon", debt: 0, days: 0 }
        : { text: "Из приложения", tone: "grey", debt: 0, days: 0 };
    }
    return {
      id: c.id,
      name: c.fullName,
      phone: c.phone,
      linked: !!c.telegramChatId,
      tgUsername: c.telegramUsername,
      bike: active?.bike.code ?? null,
      plan: shown ? `${shown.tariff.name} · ${rub(shown.price)}` : "—",
      contract: shown ? `№ ${shown.number} · ${fmtDayMonth(shown.startAt)}` : "—",
      active: !!active,
      status,
    };
  });
}
