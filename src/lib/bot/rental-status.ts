import { db } from "../db";
import { fmtDate, startOfDay } from "../dates";
import { rub } from "../money";
import { balanceOf, isDebt, isPayable, outstanding } from "../balance";
import { balanceText, escapeTelegram } from "./messages";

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
    const open = contract.charges.filter((charge) => outstanding(charge));
    const overdue = balanceOf(open.filter((charge) => isDebt(charge, now)));
    const payable = balanceOf(open.filter((charge) => isPayable(charge, now)));
    const upcoming = open.find((charge) => charge.dueAt >= today && charge.kind === "RENT");
    const last = contract.charges.findLast((charge) => charge.kind === "RENT");
    const next = contract.status === "ACTIVE"
      ? upcoming ? { date: upcoming.dueAt, amount: upcoming.amount - upcoming.paid }
        : { date: last?.periodEnd ?? contract.rentalImport?.nextChargeAt ?? startOfDay(contract.startAt), amount: contract.price }
      : null;
    return {
      bike: contract.bike.code, tariff: contract.tariff.name, periodDays: contract.periodDays, price: contract.price,
      closed: contract.status !== "ACTIVE", debt: overdue.total, payable, next,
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
    rental.payable.total ? `${balanceText(rental.payable)} Всего к оплате — <b>${rub(rental.payable.total)}</b>.` : null,
    rental.next ? `Следующая оплата — ${fmtDate(rental.next.date)}, ${rub(rental.next.amount)}.` : null,
  ].filter(Boolean).join("\n"));
  if (rentals.length > 12) list.push("Остальные аренды уточните у оператора.");
  if (rentals.length > 1) {
    const totals = rentals.reduce((sum, { payable }) => ({
      rent: sum.rent + payable.rent, penalties: sum.penalties + payable.penalties, opening: sum.opening + payable.opening,
      total: sum.total + payable.total,
    }), { rent: 0, penalties: 0, opening: 0, total: 0 });
    if (totals.total) list.push(`По всем договорам: ${balanceText(totals)} Всего к оплате — <b>${rub(totals.total)}</b>.`);
  }
  return list.join("\n\n");
}
