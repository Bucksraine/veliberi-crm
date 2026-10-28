"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { addBikeAction } from "../actions";

export function AddBike({ suggested }: { suggested: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(suggested);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const r = await addBikeAction({ code });
      if (!r.ok) return setError(r.fields?.code ?? r.error);
      setOpen(false);
      router.push(`/bikes/${r.data!.code}`);
    });
  };

  return (
    <>
      <button type="button" className="btn btn-dark" onClick={() => { setCode(suggested); setError(null); setOpen(true); }}>
        <Plus size={16} strokeWidth={2.6} color="#5CC85A" aria-hidden /> Добавить велосипед
      </button>
      {open && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <form className="modal" onSubmit={submit} role="dialog" aria-modal aria-labelledby="add-bike">
            <h2 className="h2" id="add-bike">Новый велосипед</h2>
            <div className="field">
              <label htmlFor="bike-code">Номер</label>
              <input id="bike-code" className="input" value={code} onChange={(e) => setCode(e.target.value)} autoFocus aria-invalid={!!error} />
              {error && <span className="field-error">{error}</span>}
            </div>
            <span className="muted" style={{ fontSize: 13 }}>Велосипед появится на складе. GPS-трекер привязывается по номеру.</span>
            <div className="modal-actions">
              <button type="button" className="btn btn-light" onClick={() => setOpen(false)}>Отмена</button>
              <button className="btn btn-dark" disabled={pending}>{pending ? "Добавляем…" : "Добавить"}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
