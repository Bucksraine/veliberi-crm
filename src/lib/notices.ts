import "server-only";
import { db } from "./db";
import { addDays } from "./dates";
import { rub } from "./money";
import type { DebtRow } from "./billing";
import { BREAKDOWN_KINDS } from "./rider";
import type { Notice } from "@/components/Notifications";

/** Колокольчик: курьеры, сообщившие об оплате, ошибки бота за сутки и тяжёлые долги. */
export async function notices(debts: DebtRow[], now = new Date()): Promise<Notice[]> {
  const [tickets, alarms, claimed, failed] = await Promise.all([
    db.serviceTicket.findMany({ where: { status: { in: ["NEW", "IN_PROGRESS"] } }, include: { client: true, bike: true }, orderBy: { createdAt: "desc" }, take: 10 }),
    db.bike.findMany({ where: { guard: true, guardAlarmAt: { gte: addDays(now, -1) } }, select: { code: true, guardAlarmAt: true } }),
    db.charge.findMany({
      where: { claimedAt: { not: null }, paidAt: null },
      include: { contract: { include: { client: true, bike: true } } },
      orderBy: { claimedAt: "desc" },
      take: 10,
    }),
    db.botMessage.count({ where: { status: "FAILED", createdAt: { gte: addDays(now, -1) } } }),
  ]);
  const out: Notice[] = [
    ...alarms.map((b) => ({ id: `alarm-${b.code}`, href: `/bikes/${b.code}`, title: `Тревога: ${b.code} сдвинулся на охране`, text: "Проверьте, где байк, и свяжитесь с курьером", tone: "red" as const })),
    ...tickets.map((t) => ({ id: `ticket-${t.id}`, href: `/bikes/${t.bike.code}`, title: `Поломка ${t.bike.code}: ${BREAKDOWN_KINDS[t.kind] ?? t.kind}`, text: `${t.client.fullName} · ${t.client.phone}`, tone: "amber" as const })),
  ];
  out.push(...claimed.map((c) => ({
    id: `claim-${c.id}`,
    href: "/payments",
    title: `${c.contract.client.fullName} сообщил об оплате`,
    text: `${c.contract.bike.code} · ${rub(c.amount - c.paid)} — проверьте поступление`,
    tone: "green" as const,
  })));
  for (const d of debts.filter((d) => d.days > 3)) {
    const detail = d.hasUndatedOpeningDebt ? "включает начальный долг" : `просрочено ${d.days} дн.`;
    out.push({ id: `debt-${d.contractId}`, href: `/bikes/${d.bikeCode}`, title: `Долг ${rub(d.sum)} · ${d.bikeCode}`, text: `${d.clientName}, ${detail}`, tone: "red" });
  }
  if (failed && process.env.CRM_REDUCED_RELEASE !== "1") out.push({ id: "bot-failed", href: "/bot", title: "Бот не смог отправить сообщения", text: `Ошибок за сутки: ${failed}`, tone: "amber" });
  return out;
}
