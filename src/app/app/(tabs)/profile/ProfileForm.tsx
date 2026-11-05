"use client";

import { useState, useTransition } from "react";
import { saveProfileAction } from "../../actions";

type Values = {
  fullName: string;
  telegramUsername: string;
  whatsapp: string;
  max: string;
  vk: string;
  instagram: string;
  inn: string;
  bankName: string;
  bankBik: string;
  bankAccount: string;
};

const SECTIONS: { title: string; fields: { key: keyof Values; label: string; ph?: string; mode?: "tel" | "numeric" }[] }[] = [
  { title: "Основное", fields: [{ key: "fullName", label: "Имя и фамилия" }] },
  {
    title: "Мессенджеры",
    fields: [
      { key: "telegramUsername", label: "Telegram", ph: "@username" },
      { key: "whatsapp", label: "WhatsApp", ph: "+7 900 000-00-00", mode: "tel" },
      { key: "max", label: "MAX", ph: "Номер или ник" },
    ],
  },
  {
    title: "Соцсети",
    fields: [
      { key: "vk", label: "ВКонтакте", ph: "vk.com/…" },
      { key: "instagram", label: "Instagram", ph: "@username" },
    ],
  },
  {
    title: "Реквизиты",
    fields: [
      { key: "inn", label: "ИНН", ph: "12 цифр", mode: "numeric" },
      { key: "bankName", label: "Банк", ph: "Например, Т-Банк" },
      { key: "bankBik", label: "БИК", ph: "9 цифр", mode: "numeric" },
      { key: "bankAccount", label: "Номер счёта", ph: "20 цифр", mode: "numeric" },
    ],
  },
];

export function ProfileForm({ initial }: { initial: Values }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const r = await saveProfileAction(v);
      setMsg(r.ok ? { ok: true, text: "Сохранено" } : { ok: false, text: r.error });
    });
  };

  return (
    <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {SECTIONS.map((s) => (
        <section key={s.title} className="m-card" aria-label={s.title}>
          <b style={{ fontSize: 16 }}>{s.title}</b>
          {s.fields.map((f) => (
            <div className="m-field" key={f.key}>
              <label htmlFor={`p-${f.key}`}>{f.label}</label>
              <input
                id={`p-${f.key}`}
                className="m-input"
                style={{ fontSize: 16, minHeight: 50 }}
                value={v[f.key]}
                placeholder={f.ph}
                inputMode={f.mode}
                onChange={(e) => { setV({ ...v, [f.key]: e.target.value }); setMsg(null); }}
              />
            </div>
          ))}
        </section>
      ))}
      {msg && <div className={msg.ok ? "m-note" : "m-error"} role="status">{msg.text}</div>}
      <button className="m-btn green" disabled={pending || !dirty}>{pending ? "Сохраняем…" : "Сохранить"}</button>
    </form>
  );
}
