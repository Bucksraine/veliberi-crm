"use client";

import { useRef, useState, useTransition } from "react";
import { recordPaymentAction } from "@/app/(crm)/actions";

const NBSP = / /g;
type Method = "cash" | "card" | "transfer";
type Attempt = { requestId: string; amount: number; method: Method };

/** «Отметить оплату»: сумма по умолчанию — остаток, можно принять частично. */
export function PayButton({ chargeId, left, label, who }: { chargeId: number; left: number; label?: string; who: string }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(left));
  const [method, setMethod] = useState<Method>("transfer");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [retrying, setRetrying] = useState(false);
  const attempt = useRef<Attempt | null>(null);
  const submitting = useRef(false);
  const storageKey = `veliberi.payment.${chargeId}`;

  const openForm = () => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved && !attempt.current) attempt.current = JSON.parse(saved) as Attempt;
    } catch { /* The in-memory attempt still covers retries in this view. */ }
    const saved = attempt.current;
    setAmount(String(saved?.amount ?? left));
    if (saved) setMethod(saved.method);
    setRetrying(!!saved);
    setError(saved ? "Повторите отправку, чтобы проверить результат предыдущего запроса." : null);
    setOpen(true);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;
    const raw = amount.replace(/\s/g, "");
    if (!attempt.current && !/^\d+$/.test(raw)) {
      setError("Сумма должна быть в целых рублях");
      return;
    }
    const request = attempt.current ?? { requestId: crypto.randomUUID(), amount: Number(raw), method };
    attempt.current = request;
    submitting.current = true;
    try { sessionStorage.setItem(storageKey, JSON.stringify(request)); } catch { /* Storage is optional. */ }
    setError(null);
    start(async () => {
      try {
        const r = await recordPaymentAction({ chargeId, ...request });
        attempt.current = null;
        try { sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
        setRetrying(false);
        if (r.ok) setOpen(false);
        else setError(r.fields?.amount ?? r.error);
      } catch {
        setRetrying(true);
        setError("Результат не подтверждён. Повторите отправку той же оплаты.");
      } finally {
        submitting.current = false;
      }
    });
  };

  return (
    <>
      <button type="button" className="btn btn-outline" onClick={openForm}>
        {label ?? "Отметить оплату"}
      </button>
      {open && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && !submitting.current && setOpen(false)}>
          <form className="modal" onSubmit={submit} role="dialog" aria-modal aria-labelledby={`pay-${chargeId}`}>
            <h2 className="h2" id={`pay-${chargeId}`}>Оплата · {who}</h2>
            <div className="grid-2">
              <div className="field">
                <label htmlFor={`amount-${chargeId}`}>Сумма, ₽</label>
                <input id={`amount-${chargeId}`} className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(NBSP, ""))} autoFocus aria-invalid={!!error} disabled={pending || retrying} />
              </div>
              <div className="field">
                <label htmlFor={`method-${chargeId}`}>Способ</label>
                <select id={`method-${chargeId}`} className="select" value={method} onChange={(e) => setMethod(e.target.value as Method)} disabled={pending || retrying}>
                  <option value="transfer">Перевод</option>
                  <option value="cash">Наличные</option>
                  <option value="card">Карта</option>
                </select>
              </div>
            </div>
            {error && <div className="alert error" role="alert">{error}</div>}
            <div className="modal-actions">
              <button type="button" className="btn btn-light" onClick={() => setOpen(false)} disabled={pending}>Отмена</button>
              <button className="btn btn-dark" disabled={pending}>{pending ? "Сохраняем…" : "Принять оплату"}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
