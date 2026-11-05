import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireCourier } from "@/lib/courier";
import { clientCards, courierAccount } from "@/lib/payments";
import { chargeState } from "@/lib/billing";
import { daysText, fmtDayMonth, fmtDayMonthLong } from "@/lib/dates";
import { rub } from "@/lib/money";
import { PayForm } from "./PayForm";
import { AutopayCard } from "./AutopayCard";

export const metadata: Metadata = { title: "Оплата" };

export default async function PayPage({ searchParams }: { searchParams: Promise<{ card?: string }> }) {
  const me = await requireCourier();
  const { card } = await searchParams;
  const [acc, cards] = await Promise.all([courierAccount(me.id), clientCards(me.id)]);
  if (!acc.contract && !acc.payNowCharges.length) redirect("/app");
  const def = cards.find((c) => c.isDefault);

  return (
    <>
      <header className="m-head">
        {acc.payNow > 0 && !acc.payingAhead ? (
          <>
            <span className="over">{acc.debt > 0 ? `Долг · просрочка ${daysText(acc.debtDays)}` : "К оплате сегодня"}</span>
            <div className="m-big" style={{ color: acc.debt > 0 ? "var(--a-red)" : undefined }}>{rub(acc.payNow)}</div>
          </>
        ) : (
          <>
            <span className="over">Следующий платёж{acc.nextDue ? ` · ${fmtDayMonthLong(acc.nextDue.date)}` : ""}</span>
            <div className="m-big">{acc.nextDue ? rub(acc.nextDue.amount) : "0 ₽"}</div>
          </>
        )}
      </header>

      <div className="m-body">
        {card === "added" && <div className="m-note">Карта добавлена</div>}

        {acc.payNowCharges.length > 0 && !acc.payingAhead && (
          <section className="m-card tight" aria-label="Начисления">
            {acc.payNowCharges.map((c) => {
              const st = chargeState(c);
              return (
                <div key={c.id} className="m-item">
                  <span className="grow">
                    <b>{c.contract.bike.code} · период с {fmtDayMonth(c.periodStart)}</b>
                    <span>Срок {fmtDayMonth(c.dueAt)}{c.paid > 0 ? ` · внесено ${rub(c.paid)}` : ""}</span>
                  </span>
                  <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
                    <b style={{ whiteSpace: "nowrap", fontSize: 16 }}>{rub(c.amount - c.paid)}</b>
                    <span className={`m-pill ${st === "overdue" ? "red" : "amber"}`} style={{ fontSize: 11, padding: "3px 8px" }}>
                      {st === "overdue" ? "просрочено" : "сегодня"}
                    </span>
                  </span>
                </div>
              );
            })}
          </section>
        )}

        <h2 className="m-section-title">Способ оплаты</h2>
        <PayForm amount={acc.payNow > 0 ? acc.payNow : null} cards={cards.map(({ id, brand, last4, expMonth, expYear, isDefault }) => ({ id, brand, last4, expMonth, expYear, isDefault }))} />

        {acc.payingAhead && acc.payNow > 0 && <span className="m-sub" style={{ padding: "0 4px" }}>Долгов нет — следующий период можно оплатить заранее.</span>}

        <AutopayCard on={me.autopay} cardLast4={def?.last4 ?? null} />
      </div>
    </>
  );
}
