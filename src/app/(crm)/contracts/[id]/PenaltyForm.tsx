"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { addManualPenaltyAction, correctPenaltyAction } from "../../actions";
import { MANUAL_PENALTIES, type ManualPenaltyCode } from "@/lib/penalty-catalog";
import { rub } from "@/lib/money";

type Target = { id: number; amount: number; paid: number };
type Attempt = { kind: "issue"; input: Parameters<typeof addManualPenaltyAction>[0] } |
  { kind: "correct"; input: Parameters<typeof correctPenaltyAction>[0] };

export function PenaltyForm({ contractId, today, target }: { contractId: number; today: string; target?: Target }) {
  const titleId = useId();
  const attempt = useRef<Attempt | null>(null);
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const label = target ? "Уменьшить штраф" : "Начислить штраф";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!attempt.current) {
      const fields = new FormData(event.currentTarget);
      const common = { contractId, basis: String(fields.get("basis")).trim(), requestId: crypto.randomUUID() };
      attempt.current = target ? { kind: "correct", input: {
        ...common, penaltyId: target.id, expectedAmount: target.amount, amount: Number(fields.get("amount")),
      } } : { kind: "issue", input: {
        ...common, code: String(fields.get("code")) as ManualPenaltyCode, occurredAt: String(fields.get("occurredAt")),
      } };
    }
    const request = attempt.current;
    setError("");
    start(async () => {
      try {
        const result = request.kind === "issue" ? await addManualPenaltyAction(request.input) : await correctPenaltyAction(request.input);
        attempt.current = null;
        setRetry(false);
        if (result.ok) setOpen(false);
        else setError(result.fields?.basis ?? result.fields?.occurredAt ?? result.fields?.amount ?? result.error);
      } catch {
        setRetry(true);
        setError("Результат не подтверждён. Повторите отправку, чтобы проверить эту операцию.");
      }
    });
  }

  return <>
    <button className="btn btn-outline" type="button" onClick={() => setOpen(true)}>{label}</button>
    {open && <div className="modal-back" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !pending && !retry) setOpen(false);
    }}>
      <form className="modal" onSubmit={submit} role="dialog" aria-modal aria-labelledby={titleId}>
        <h2 className="h2" id={titleId}>{label}</h2>
        {target ? <div className="field">
          <label htmlFor={titleId + "-amount"}>Новая сумма штрафа, ₽</label>
          <input id={titleId + "-amount"} name="amount" className="input" type="number" step={1} min={target.paid}
            max={target.amount - 1} defaultValue={target.paid} required disabled={pending || retry} />
          {target.paid > 0 && <span className="small muted">Уже принято {rub(target.paid)}</span>}
        </div> : <>
          <div className="field">
            <label htmlFor={titleId + "-code"}>Вид штрафа</label>
            <select id={titleId + "-code"} name="code" className="select" disabled={pending || retry} required>
              {Object.entries(MANUAL_PENALTIES).map(([code, value]) => <option key={code} value={code}>
                {value.label} · {rub(value.amount)}
              </option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor={titleId + "-date"}>Дата события</label>
            <input id={titleId + "-date"} name="occurredAt" className="input" type="date" defaultValue={today}
              max={today} required disabled={pending || retry} />
          </div>
        </>}
        <div className="field">
          <label htmlFor={titleId + "-basis"}>{target ? "Основание корректировки" : "Основание начисления"}</label>
          <textarea id={titleId + "-basis"} name="basis" className="input" required maxLength={500} rows={3}
            disabled={pending || retry} />
        </div>
        {error && <div className="alert error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-light" disabled={pending || retry} onClick={() => setOpen(false)}>Отмена</button>
          <button className="btn btn-dark" disabled={pending}>{pending ? "Сохраняем…" : retry ? "Повторить отправку" : "Подтвердить"}</button>
        </div>
      </form>
    </div>}
  </>;
}
