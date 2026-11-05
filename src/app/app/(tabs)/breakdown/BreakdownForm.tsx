"use client";

import { useState, useTransition } from "react";
import { reportBreakdownAction } from "../../actions";

export function BreakdownForm({ kinds }: { kinds: [string, string][] }) {
  const [kind, setKind] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const send = () =>
    start(async () => {
      setError(null);
      const r = await reportBreakdownAction(kind ?? "", comment);
      if (!r.ok) setError(r.error);
    });

  return (
    <>
      <div className="m-chips" role="radiogroup" aria-label="Что случилось">
        {kinds.map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} className="m-chip" onClick={() => setKind(k)}>
            {label}
          </button>
        ))}
      </div>
      <div className="m-field">
        <label htmlFor="bd-comment">Подробности</label>
        <textarea id="bd-comment" className="m-input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Например: не включается после замены аккумулятора" />
      </div>
      {error && <div className="m-error" role="alert">{error}</div>}
      <button className="m-btn" onClick={send} disabled={pending || !kind}>
        {pending ? "Отправляем…" : "Отправить механику"}
      </button>
    </>
  );
}
