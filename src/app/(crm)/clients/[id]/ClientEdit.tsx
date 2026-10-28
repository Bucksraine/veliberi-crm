"use client";

import { useState, useTransition } from "react";
import { Pencil } from "lucide-react";
import { updateClientAction } from "../../actions";

type Client = { id: number; fullName: string; passport: string; phone: string; telegramUsername: string; note: string };

export function ClientEdit({ client }: { client: Client }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(client);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const set = (k: keyof Client) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const r = await updateClientAction(v);
      if (r.ok) setOpen(false);
      else {
        setErrors(r.fields ?? {});
        setError(r.error);
      }
    });
  };

  return (
    <>
      <button type="button" className="btn btn-light" onClick={() => { setV(client); setErrors({}); setError(null); setOpen(true); }}>
        <Pencil size={16} aria-hidden /> Изменить
      </button>
      {open && (
        <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <form className="modal wide" onSubmit={submit} role="dialog" aria-modal aria-labelledby="edit-client">
            <h2 className="h2" id="edit-client">Данные клиента</h2>
            <div className="field">
              <label htmlFor="e-fio">ФИО</label>
              <input id="e-fio" className="input" value={v.fullName} onChange={set("fullName")} aria-invalid={!!errors.fullName} />
              {errors.fullName && <span className="field-error">{errors.fullName}</span>}
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="e-pass">Паспорт</label>
                <input id="e-pass" className="input" value={v.passport} onChange={set("passport")} aria-invalid={!!errors.passport} />
                {errors.passport && <span className="field-error">{errors.passport}</span>}
              </div>
              <div className="field">
                <label htmlFor="e-tel">Телефон</label>
                <input id="e-tel" className="input" type="tel" value={v.phone} onChange={set("phone")} aria-invalid={!!errors.phone} />
                {errors.phone && <span className="field-error">{errors.phone}</span>}
              </div>
            </div>
            <div className="field">
              <label htmlFor="e-tg">Telegram курьера</label>
              <input id="e-tg" className="input" value={v.telegramUsername} onChange={set("telegramUsername")} placeholder="@username" aria-invalid={!!errors.telegramUsername} />
              {errors.telegramUsername && <span className="field-error">{errors.telegramUsername}</span>}
            </div>
            <div className="field">
              <label htmlFor="e-note">Заметка</label>
              <textarea id="e-note" className="textarea" value={v.note} onChange={set("note")} placeholder="Например: работает в Яндекс Еде, удобно звонить после 18:00" />
            </div>
            {error && !Object.keys(errors).length && <div className="alert error">{error}</div>}
            <div className="modal-actions">
              <button type="button" className="btn btn-light" onClick={() => setOpen(false)}>Отмена</button>
              <button className="btn btn-dark" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
