"use client";

import { useState, useTransition } from "react";
import { cancelBankAction, confirmBankAction } from "../actions";

const BANKS = ["Сбербанк", "Т-Банк", "Альфа-Банк", "ВТБ", "Газпромбанк", "Озон Банк"];
const BRAND = { visa: "Visa", mastercard: "Mastercard", mir: "МИР" } as Record<string, string>;

export function BankConfirm({ id, bind, cards }: { id: string; bind: boolean; cards: { brand: string; last4: string }[] }) {
  const [bank, setBank] = useState(BANKS[0]);
  const [card, setCard] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const confirm = () =>
    start(async () => {
      setError(null);
      const r = await confirmBankAction(id, card);
      if (!r.ok) return setError(r.error);
      window.location.assign(r.data!.redirect);
    });

  return (
    <>
      <section className="m-card" aria-label={bind ? "Карта" : "Банк"}>
        <b>{bind ? "Тестовая карта" : "Выберите банк"}</b>
        <div className="m-chips" role="radiogroup">
          {bind
            ? cards.map((c, i) => (
                <button key={c.last4} type="button" role="radio" aria-checked={card === i} className="m-chip" onClick={() => setCard(i)}>
                  {BRAND[c.brand]} •••• {c.last4}
                </button>
              ))
            : BANKS.map((b) => (
                <button key={b} type="button" role="radio" aria-checked={bank === b} className="m-chip" onClick={() => setBank(b)}>
                  {b}
                </button>
              ))}
        </div>
      </section>
      {error && <div className="m-error">{error}</div>}
      <button className="m-btn" onClick={confirm} disabled={pending}>
        {pending ? "Подождите…" : bind ? "Привязать карту" : `Оплатить в «${bank}»`}
      </button>
      <form action={cancelBankAction.bind(null, id)}>
        <button className="m-btn dark" disabled={pending}>Отменить</button>
      </form>
    </>
  );
}
