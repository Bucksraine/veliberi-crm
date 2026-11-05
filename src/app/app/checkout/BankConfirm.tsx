"use client";

import { useState, useTransition } from "react";
import { cancelBankAction, confirmBankAction } from "../actions";

const BANKS = ["Сбербанк", "Т-Банк", "Альфа-Банк", "ВТБ", "Газпромбанк", "Озон Банк"];

export function BankConfirm({ id, method, saveCard }: { id: string; method: string; saveCard: boolean }) {
  const [bank, setBank] = useState(BANKS[0]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const confirm = () =>
    start(async () => {
      setError(null);
      const r = await confirmBankAction(id);
      if (!r.ok) return setError(r.error);
      window.location.assign(`/app/checkout/done?id=${id}`);
    });

  return (
    <>
      {method === "sbp" ? (
        <section className="m-card" aria-label="Банк">
          <b>Выберите банк</b>
          <div className="m-options" role="radiogroup">
            {BANKS.map((b) => (
              <button key={b} type="button" role="radio" aria-checked={bank === b} className="m-option" onClick={() => setBank(b)}>
                <span className="grow"><b>{b}</b></span>
                <span className="m-radio" />
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className="m-card" aria-label="Карта">
          <b>Тестовая карта •••• 4242</b>
          <span className="m-sub">{saveCard ? "Карта сохранится для автоплатежа" : "Карта не сохраняется"}</span>
        </section>
      )}
      {error && <div className="m-error">{error}</div>}
      <button className="m-btn" style={{ background: "#1d2733" }} onClick={confirm} disabled={pending}>
        {pending ? "Проводим платёж…" : method === "sbp" ? `Оплатить в «${bank}»` : "Подтвердить оплату"}
      </button>
      <form action={cancelBankAction.bind(null, id)}>
        <button className="m-btn light" disabled={pending}>Отменить</button>
      </form>
    </>
  );
}
