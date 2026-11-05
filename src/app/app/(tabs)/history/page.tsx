import type { Metadata } from "next";
import { CreditCard, QrCode, RefreshCw, Wallet } from "lucide-react";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { fmtDayMonth, fmtTime } from "@/lib/dates";
import { rub } from "@/lib/money";

export const metadata: Metadata = { title: "История" };

const METHOD: Record<string, { label: string; icon: typeof Wallet }> = {
  sbp: { label: "СБП", icon: QrCode },
  card: { label: "Карта", icon: CreditCard },
  autopay: { label: "Автоплатёж", icon: RefreshCw },
  transfer: { label: "Перевод", icon: Wallet },
  cash: { label: "Наличные", icon: Wallet },
};

export default async function HistoryPage() {
  const me = await requireCourier();
  const payments = await db.payment.findMany({
    where: { contract: { clientId: me.id } },
    include: { contract: { include: { bike: true } } },
    orderBy: { paidAt: "desc" },
    take: 60,
  });
  const total = payments.reduce((s, p) => s + p.amount, 0);

  // Группировка по дням: одна оплата может разложиться на несколько начислений.
  const groups = new Map<string, typeof payments>();
  for (const p of payments) {
    const k = `${fmtDayMonth(p.paidAt)}|${fmtTime(p.paidAt)}|${p.method}|${p.contract.bike.code}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }

  return (
    <>
      <header className="m-top">
        <span className="hint">Оплачено за всё время</span>
        <div className="m-big">{rub(total)}</div>
      </header>
      <div className="m-body">
        <section className="m-card flat" aria-label="Платежи">
          {[...groups.entries()].map(([k, list]) => {
            const [day, time, method, bike] = k.split("|");
            const m = METHOD[method] ?? METHOD.transfer;
            const Icon = m.icon;
            return (
              <div key={k} className="m-list-item">
                <span className="m-ico green"><Icon size={20} aria-hidden /></span>
                <span className="grow">
                  <b>{rub(list.reduce((s, p) => s + p.amount, 0))}</b>
                  <span>{bike} · {m.label}</span>
                </span>
                <span className="m-sub" style={{ textAlign: "right" }}>{day}<br />{time}</span>
              </div>
            );
          })}
          {!payments.length && <div className="empty">Платежей пока нет</div>}
        </section>
      </div>
    </>
  );
}
