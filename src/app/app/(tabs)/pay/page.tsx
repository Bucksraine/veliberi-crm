import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireCourier } from "@/lib/courier";
import { courierAccount } from "@/lib/payments";
import { chargeState } from "@/lib/billing";
import { daysText, fmtDayMonth, fmtDayMonthLong } from "@/lib/dates";
import { rub } from "@/lib/money";
import { PayForm } from "./PayForm";
import { AutopayCard } from "./AutopayCard";

export const metadata: Metadata = { title: "Оплата" };

export default async function PayPage() {
  const me = await requireCourier();
  const acc = await courierAccount(me.id);
  if (!acc.contract && !acc.payNowCharges.length) redirect("/app");

  return (
    <>
      <header className="m-top">
        {acc.payNow > 0 ? (
          <>
            <span className="hint">{acc.payingAhead ? "Следующий платёж — можно оплатить заранее" : "К оплате сейчас"}</span>
            <div className="m-big" style={{ color: acc.debt ? "#ff8a78" : "#fff" }}>{rub(acc.payNow)}</div>
            {acc.debt > 0 && <span className="hint" style={{ color: "#ffb4a8" }}>Просрочка {daysText(acc.debtDays)}</span>}
          </>
        ) : (
          <>
            <span className="hint">Всё оплачено</span>
            <div className="m-big">{acc.nextDue ? rub(acc.nextDue.amount) : "0 ₽"}</div>
            {acc.nextDue && <span className="hint">Следующий платёж — {fmtDayMonthLong(acc.nextDue.date)}</span>}
          </>
        )}
      </header>

      <div className="m-body">
        {acc.payNowCharges.length > 0 && (
          <section className="m-card flat" aria-label="Начисления">
            {acc.payNowCharges.map((c) => {
              const st = chargeState(c);
              return (
                <div key={c.id} className="m-list-item">
                  <span className="grow">
                    <b>{c.contract.bike.code} · за период с {fmtDayMonth(c.periodStart)}</b>
                    <span>Срок {fmtDayMonth(c.dueAt)}{c.paid > 0 ? ` · внесено ${rub(c.paid)}` : ""}</span>
                  </span>
                  <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                    <b style={{ whiteSpace: "nowrap" }}>{rub(c.amount - c.paid)}</b>
                    <span className={`status ${st === "overdue" ? "debt" : "soon"}`} style={{ fontSize: 11, padding: "3px 8px" }}>
                      {st === "overdue" ? "Просрочено" : st === "today" ? "Сегодня" : "Скоро"}
                    </span>
                  </span>
                </div>
              );
            })}
          </section>
        )}

        {acc.payNow > 0 ? (
          <PayForm amount={acc.payNow} savedCard={me.cardToken ? me.cardMask : null} />
        ) : (
          <div className="m-banner ok"><div className="t"><div><b>Долгов нет</b><span>{me.autopay && me.cardMask ? `Следующий платёж спишем с карты ${me.cardMask} автоматически.` : "Напомним о следующем платеже заранее."}</span></div></div></div>
        )}

        <AutopayCard on={me.autopay} cardMask={me.cardToken ? me.cardMask : null} />
      </div>
    </>
  );
}
