"use client";

import { useState, useTransition } from "react";
import { Plus, QrCode } from "lucide-react";
import { rub } from "@/lib/money";
import { addCardAction, startPaymentAction } from "../../actions";
import { CardFace } from "../../CardFace";

type Card = { id: number; brand: string; last4: string; expMonth: number; expYear: number; isDefault: boolean };
type Choice = { method: "sbp" } | { method: "card"; cardId: number };

/** Кошелёк: карты листаются вбок, рядом СБП и «Добавить карту». Выбор — тапом. */
export function PayForm({ amount, cards }: { amount: number | null; cards: Card[] }) {
  const def = cards.find((c) => c.isDefault) ?? cards[0];
  const [choice, setChoice] = useState<Choice>(def ? { method: "card", cardId: def.id } : { method: "sbp" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const pay = () =>
    start(async () => {
      setError(null);
      const r = await startPaymentAction(choice);
      if (!r.ok) return setError(r.error);
      window.location.assign(r.data!.redirect);
    });

  const addCard = () =>
    start(async () => {
      const r = await addCardAction("/app/pay");
      if (!r.ok) return setError(r.error);
      window.location.assign(r.data!.redirect);
    });

  const isCard = (id: number) => choice.method === "card" && choice.cardId === id;

  return (
    <>
      <div className="m-wallet" role="radiogroup" aria-label="Способ оплаты">
        {cards.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={isCard(c.id)} className={`m-pay-tile ${c.brand}`} onClick={() => setChoice({ method: "card", cardId: c.id })}>
            <CardFace {...c} selected={isCard(c.id)} />
          </button>
        ))}
        <button type="button" role="radio" aria-checked={choice.method === "sbp"} className="m-pay-tile sbp" onClick={() => setChoice({ method: "sbp" })}>
          <span className="top"><span>Без карты</span></span>
          {choice.method === "sbp" && <span className="tick">✓</span>}
          <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <QrCode size={28} aria-hidden />
            <span>
              <b style={{ display: "block", fontSize: 19 }}>СБП</b>
              <span className="exp">из приложения банка</span>
            </span>
          </span>
        </button>
        <button type="button" className="m-pay-tile add" onClick={addCard} disabled={pending}>
          <Plus size={26} aria-hidden />
          Добавить карту
        </button>
      </div>
      {error && <div className="m-error" role="alert">{error}</div>}
      {amount !== null && amount > 0 && (
        <div className="m-sticky" style={{ margin: "0 -16px" }}>
          <button className="m-btn" onClick={pay} disabled={pending}>
            {pending ? "Подождите…" : `Оплатить ${rub(amount)}`}
          </button>
        </div>
      )}
    </>
  );
}
