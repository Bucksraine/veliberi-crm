import "server-only";
import { db } from "./db";
import { addDays } from "./dates";
import { rub } from "./money";
import type { DebtRow } from "./billing";
import type { Notice } from "@/components/Notifications";

/** Колокольчик: курьеры, сообщившие об оплате, ошибки бота за сутки и тяжёлые долги. */
export async function notices(debts: DebtRow[], now = new Date()): Promise<Notice[]> {
  const [requests, claimed, failed] = await Promise.all([
    db.rentalRequest.findMany({ where: { status: "NEW" }, include: { client: true, point: true, tariff: true }, orderBy: { createdAt: "desc" }, take: 10 }),
    db.charge.findMany({
      where: { claimedAt: { not: null }, paidAt: null },
      include: { contract: { include: { client: true, bike: true } } },
      orderBy: { claimedAt: "desc" },
      take: 10,
    }),
    db.botMessage.count({ where: { status: "FAILED", createdAt: { gte: addDays(now, -1) } } }),
  ]);
  const out: Notice[] = requests.map((r) => ({
    id: `req-${r.id}`,
    href: `/contracts/new?client=${r.clientId}`,
    title: `Заявка из приложения: ${r.client.fullName}`,
    text: `${r.point.name} · ${r.tariff.name} · ${r.client.phone}`,
    tone: "green" as const,
  }));
  out.push(...claimed.map((c) => ({
    id: `claim-${c.id}`,
    href: "/payments",
    title: `${c.contract.client.fullName} сообщил об оплате`,
    text: `${c.contract.bike.code} · ${rub(c.amount - c.paid)} — проверьте поступление`,
    tone: "green" as const,
  })));
  for (const d of debts.filter((d) => d.days > 3)) {
    out.push({ id: `debt-${d.contractId}`, href: `/bikes/${d.bikeCode}`, title: `Долг ${rub(d.sum)} · ${d.bikeCode}`, text: `${d.clientName}, просрочено ${d.days} дн.`, tone: "red" });
  }
  if (failed) out.push({ id: "bot-failed", href: "/bot", title: "Бот не смог отправить сообщения", text: `Ошибок за сутки: ${failed}`, tone: "amber" });
  return out;
}
