import Link from "next/link";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import { chargeState } from "@/lib/billing";
import { addDays, fmtDayMonth, fmtDayNum, startOfDay } from "@/lib/dates";
import { rub } from "@/lib/money";
import { paymentsOverview } from "@/lib/stats";
import { GPS_PROVIDER } from "@/lib/gps";
import { PayButton } from "@/components/PayButton";

export const metadata: Metadata = { title: "Оплаты" };

const STATE_UI = {
  overdue: { text: "Просрочено", tone: "debt" },
  today: { text: "Срок сегодня", tone: "soon" },
  soon: { text: "Скоро срок", tone: "soon" },
  upcoming: { text: "Ожидается", tone: "grey" },
  paid: { text: "Оплачено", tone: "ok" },
} as const;

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ contract?: string }> }) {
  const filter = (await searchParams).contract;
  const contractId = typeof filter === "string" && /^\d{1,9}$/.test(filter) ? Number(filter) : undefined;
  const now = new Date();
  const today = startOfDay(now);
  const [ov, open, paid] = await Promise.all([
    paymentsOverview(now),
    db.charge.findMany({
      where: { contractId, paidAt: null, ...(contractId ? {} : { dueAt: { lte: addDays(today, 7) } }) },
      include: { contract: { include: { client: true, bike: true } } },
      orderBy: { dueAt: "asc" },
    }),
    db.charge.findMany({
      where: { contractId, paidAt: contractId ? { not: null } : { gte: addDays(today, -7) }, amount: { gt: 0 } },
      include: { contract: { include: { client: true, bike: true } } },
      orderBy: { paidAt: "desc" },
      take: 15,
    }),
  ]);
  const max = Math.max(1, ...ov.bars.map((b) => b.sum));
  const rows = [...open, ...paid];

  return (
    <main className="main">
      <div className="titles" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <h1 className="h1">Оплаты</h1>
        {contractId !== undefined && <Link className="link" href="/payments">Начисления выбранного договора · Все оплаты →</Link>}
        <span className="sub">Отметили оплату — долг пропадает во всей системе{GPS_PROVIDER.demo ? " · демо-данные" : ""}</span>
      </div>

      <div className="row-wrap">
        <section aria-label="Поступления по дням" className="card pad" style={{ flex: "2 1 460px", minWidth: 0, display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span style={{ fontSize: 13, color: "var(--text-2)", fontWeight: 500 }}>Поступило за 2 недели</span>
              <span style={{ fontSize: 32, fontWeight: 800, letterSpacing: -1 }}>{rub(ov.total)}</span>
            </div>
            <span className={`delta ${ov.delta >= 0 ? "good" : "bad"}`} style={{ padding: "4px 10px" }}>
              {ov.delta >= 0 ? "+" : "−"}{Math.abs(ov.delta)}% к прошлым 2 неделям
            </span>
          </div>
          <div className="bars" role="img" aria-label={`Поступления по дням за 14 дней, всего ${rub(ov.total)}`}>
            {ov.bars.map((b, i) => (
              <div key={i} className={`col${i === ov.bars.length - 1 ? " today" : ""}`}>
                <span className="tip">{rub(b.sum)}</span>
                <div className="bar" style={{ height: `${Math.round((b.sum / max) * 100)}%` }} />
                <span>{fmtDayNum(b.day)}</span>
              </div>
            ))}
          </div>
        </section>

        <div style={{ flex: "1 1 260px", minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="card pad" style={{ display: "flex", flexDirection: "column", gap: 8, boxShadow: "none" }}>
            <span style={{ fontSize: 13, color: "var(--text-2)", fontWeight: 500 }}>Ожидается на этой неделе</span>
            <span style={{ fontSize: 28, fontWeight: 800, letterSpacing: -0.5 }}>{rub(ov.expected)}</span>
          </div>
          <div className="card pad" style={{ display: "flex", flexDirection: "column", gap: 8, boxShadow: "none" }}>
            <span style={{ fontSize: 13, color: "var(--text-2)", fontWeight: 500 }}>Задолженность сейчас</span>
            <span style={{ fontSize: 28, fontWeight: 800, letterSpacing: -0.5, color: "var(--red)" }}>{rub(ov.overdue)}</span>
            <div className="progress"><div style={{ width: `${ov.overdueShare}%` }} /></div>
            <span className="small muted">{ov.overdueShare}% от ожидаемых оплат</span>
          </div>
        </div>
      </div>

      <div className="card table-wrap">
        <table className="table" style={{ minWidth: 760 }}>
          <thead>
            <tr><th>Клиент</th><th>Велосипед</th><th>Срок</th><th>Сумма</th><th>Статус</th><th><span className="sr-only">Действие</span></th></tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const st = STATE_UI[chargeState(c, now)];
              const left = c.amount - c.paid;
              return (
                <tr key={c.id}>
                  <td style={{ fontWeight: 600 }}>
                    <Link href={`/clients/${c.contract.clientId}`} style={{ color: "inherit" }}>{c.contract.client.fullName}</Link>
                  </td>
                  <td><Link href={`/bikes/${c.contract.bike.code}`} className="bike-tag">{c.contract.bike.code}</Link></td>
                  <td className="soft">{c.kind === "OPENING_BALANCE" ? "Начальный долг" : c.kind === "PENALTY" ? `Штраф · ${fmtDayMonth(c.dueAt)}` : fmtDayMonth(c.dueAt)}</td>
                  <td className="num">{rub(left > 0 ? left : c.amount)}</td>
                  <td>
                    <span className={`status ${st.tone}`}>{st.text}</span>
                    {c.claimedAt && left > 0 && <div className="tiny-green" style={{ marginTop: 4 }}>курьер сообщил об оплате</div>}
                  </td>
                  <td style={{ padding: "8px 20px", textAlign: "right" }}>
                    {left > 0 && <PayButton chargeId={c.id} left={left} who={c.contract.client.fullName} />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <div className="empty">Ближайших оплат нет</div>}
      </div>
    </main>
  );
}
