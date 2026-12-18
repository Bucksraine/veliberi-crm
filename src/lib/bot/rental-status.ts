import { db } from "../db";
import { fmtDate, startOfDay } from "../dates";
import { rub } from "../money";
import { escapeTelegram } from "./messages";

export async function rentalStatus(clientId: number, now = new Date()) {
  const contracts = await db.contract.findMany({
    where: { clientId, OR: [{ status: "ACTIVE" }, { charges: { some: { paidAt: null } } }] },
    include: {
      bike: { select: { code: true } }, tariff: { select: { name: true } }, rentalImport: { select: { nextChargeAt: true } },
      charges: { orderBy: [{ dueAt: "asc" }, { id: "asc" }] },
    }, orderBy: [{ status: "asc" }, { id: "asc" }],
  });
  const today = startOfDay(now);
  return contracts.map((contract) => {
    const open = contract.charges.filter((charge) => charge.paid < charge.amount);
    const overdue = open.filter((charge) => charge.dueAt < today);
    const upcoming = open.find((charge) => charge.dueAt >= today && charge.kind === "RENT");
    const last = contract.charges.findLast((charge) => charge.kind === "RENT");
    const next = contract.status === "ACTIVE"
      ? upcoming ? { date: upcoming.dueAt, amount: upcoming.amount - upcoming.paid }
        : { date: last?.periodEnd ?? contract.rentalImport?.nextChargeAt ?? startOfDay(contract.startAt), amount: contract.price }
      : null;
    return {
      bike: contract.bike.code, tariff: contract.tariff.name, periodDays: contract.periodDays, price: contract.price,
      closed: contract.status !== "ACTIVE", debt: overdue.reduce((sum, c) => sum + c.amount - c.paid, 0), next,
    };
  });
}

export async function rentalStatusText(clientId: number, now = new Date()): Promise<string> {
  const rentals = await rentalStatus(clientId, now);
  if (!rentals.length) return "Действующих аренд и неоплаченных начислений нет.";
  const list = rentals.slice(0, 12).map((rental) => [
    `<b>${escapeTelegram(rental.bike)}</b> · ${rental.closed ? "аренда закрыта" : "действующая аренда"}`,
    `${escapeTelegram(rental.tariff)} · ${rub(rental.price)} за ${rental.periodDays} дн.`,
    rental.debt ? `Текущий долг — <b>${rub(rental.debt)}</b>.` : "Просроченной задолженности нет.",
    rental.next ? `Следующая оплата — ${fmtDate(rental.next.date)}, ${rub(rental.next.amount)}.` : null,
  ].filter(Boolean).join("\n"));
  if (rentals.length > 12) list.push("Остальные аренды уточните у оператора.");
  return list.join("\n\n");
}
