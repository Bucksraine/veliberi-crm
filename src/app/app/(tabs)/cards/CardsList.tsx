"use client";

import { useState, useTransition } from "react";
import { Plus, Star, Trash2 } from "lucide-react";
import { addCardAction, removeCardAction, setDefaultCardAction } from "../../actions";
import { CardFace } from "../../CardFace";

type Card = { id: number; brand: string; last4: string; expMonth: number; expYear: number; isDefault: boolean };

export function CardsList({ cards }: { cards: Card[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Ошибка");
    });

  const add = () =>
    start(async () => {
      const r = await addCardAction("/app/cards");
      if (!r.ok) return setError(r.error);
      window.location.assign(r.data!.redirect);
    });

  return (
    <>
      {cards.map((c) => (
        <div key={c.id} className="m-card" style={{ gap: 12 }}>
          <div className={`m-pay-tile ${c.brand}`} style={{ width: "100%", height: 150 }}>
            <CardFace {...c} />
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {!c.isDefault && (
              <button className="m-btn sm dark" style={{ flex: 1 }} disabled={pending} onClick={() => run(() => setDefaultCardAction(c.id))}>
                <Star size={16} aria-hidden /> Сделать основной
              </button>
            )}
            <button
              className="m-btn sm dark"
              style={{ flex: c.isDefault ? 1 : "0 0 auto", color: "var(--a-red)" }}
              disabled={pending}
              onClick={() => confirm(`Удалить карту •••• ${c.last4}?`) && run(() => removeCardAction(c.id))}
            >
              <Trash2 size={16} aria-hidden /> Удалить
            </button>
          </div>
        </div>
      ))}
      {!cards.length && <div className="m-card"><span className="m-sub">Карт пока нет. Добавьте карту, чтобы платить в одно касание и включить автоплатёж.</span></div>}
      {error && <div className="m-error" role="alert">{error}</div>}
      <button className="m-btn" onClick={add} disabled={pending}>
        <Plus size={20} aria-hidden /> Добавить карту
      </button>
    </>
  );
}
