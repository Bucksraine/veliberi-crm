"use client";

import { useState, useTransition } from "react";
import { recordPaymentAction } from "@/app/(crm)/actions";

const NBSP = / /g;

/** «Отметить оплату»: сумма по умолчанию — остаток, можно принять частично. */
export function PayButton({ chargeId, left, label, who }: { chargeId: number; left: number; label?: string; who: string }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(left));
  const [method, setMethod] = useState<"cash" | "card" | "transfer">("transfer");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await recordPaymentAction({ chargeId, amount: Number(amount.replace(/\s| /g, "")), method });
      if (r.ok) setOpen(false);
      else setError(r.fields?.amount ?? r.error);
    });
  };

  return (
    <>
      <button type="button" className="btn btn-outline" onClick={() => { setAmount(String(left)); setError(null); setOpen(true); }}>
        {label ?? "Отметить оплату"}
      </button>
      {open && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <form className="modal" onSubmit={submit} role="dialog" aria-modal aria-labelledby={`pay-${chargeId}`}>
            <h2 className="h2" id={`pay-${chargeId}`}>Оплата · {who}</h2>
            <div className="grid-2">
              <div className="field">
                <label htmlFor={`amount-${chargeId}`}>Сумма, ₽</label>
                <input id={`amount-${chargeId}`} className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(NBSP, ""))} autoFocus aria-invalid={!!error} />
              </div>
              <div className="field">
                <label htmlFor={`method-${chargeId}`}>Способ</label>
                <select id={`method-${chargeId}`} className="select" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                  <option value="transfer">Перевод</option>
                  <option value="cash">Наличные</option>
                  <option value="card">Карта</option>
                </select>
              </div>
            </div>
            {error && <div className="alert error" role="alert">{error}</div>}
            <div className="modal-actions">
              <button type="button" className="btn btn-light" onClick={() => setOpen(false)}>Отмена</button>
              <button className="btn btn-dark" disabled={pending}>{pending ? "Сохраняем…" : "Принять оплату"}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
