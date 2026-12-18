import { db } from "@/lib/db";
import { balanceOf, isDebt, outstanding } from "@/lib/balance";
import { fmtDate, fmtTime, mskDateInput } from "@/lib/dates";
import { rub } from "@/lib/money";
import { penaltyLabel } from "@/lib/penalty-catalog";
import { PayButton } from "@/components/PayButton";
import { PenaltyForm } from "./PenaltyForm";

export async function ContractPenalties({ id, active, client }: { id: number; active: boolean; client: string }) {
  const now = new Date();
  const [open, penalties] = await Promise.all([
    db.charge.findMany({ where: { contractId: id, paidAt: null },
      select: { kind: true, dueAt: true, paid: true, amount: true } }),
    db.penalty.findMany({ where: { charge: { contractId: id } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { charge: true, corrections: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] } } }),
  ]);
  const balance = balanceOf(open.filter((charge) => isDebt(charge, now)));
  const today = mskDateInput(now);

  return <section id="penalties" className="card pad-lg" aria-label="Штрафы по договору">
    <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
      <h2 className="h2">Штрафы по договору</h2>
      {active && <PenaltyForm contractId={id} today={today} />}
    </div>
    <div className="facts" style={{ marginTop: 16 }}>
      <div className="f"><span>Долг по аренде</span><b>{rub(balance.rent)}</b></div>
      <div className="f"><span>Штрафы к оплате</span><b>{rub(balance.penalties)}</b></div>
      {balance.opening > 0 && <div className="f"><span>Начальный долг</span><b>{rub(balance.opening)}</b></div>}
      <div className="f"><span>Общая задолженность</span><b>{rub(balance.total)}</b></div>
    </div>
    {penalties.map((penalty) => {
      const left = outstanding(penalty.charge);
      return <div key={penalty.id} className="rule" style={{ flexWrap: "wrap", marginTop: 12 }}>
        <div className="t" style={{ flex: "1 1 200px", overflowWrap: "anywhere" }}>
          <b>{penaltyLabel(penalty.code)} · {rub(penalty.charge.amount)}</b>
          <span>{fmtDate(penalty.occurredAt)} · Начислил {penalty.actorName}</span>
          <span>{penalty.basis}</span>
          <span>{left ? "Остаток " + rub(left) : penalty.charge.amount === 0 ? "Списан" : "Остатка нет"}</span>
          {penalty.corrections.length > 0 && <details className="small">
            <summary>История корректировок</summary>
            <ul style={{ paddingLeft: 18 }}>
              {penalty.corrections.map((event) => <li key={event.id}>
                {fmtDate(event.createdAt)} · {fmtTime(event.createdAt)} МСК · {event.actorName} · {rub(event.before)} → {rub(event.after)} · {event.basis}
              </li>)}
            </ul>
          </details>}
        </div>
        {left > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <PenaltyForm contractId={id} today={today} target={{ id: penalty.id, amount: penalty.charge.amount, paid: penalty.charge.paid }} />
          <PayButton chargeId={penalty.chargeId} left={left} who={client} label="Отметить оплату" />
        </div>}
      </div>;
    })}
    {!penalties.length && <div className="empty" style={{ padding: "12px 0 0", textAlign: "left" }}>Штрафов нет</div>}
  </section>;
}
