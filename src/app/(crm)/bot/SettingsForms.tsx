"use client";

import { useState, useTransition } from "react";
import { updateBotSettingsAction, updateCompanyAction } from "../actions";

export function SettingsForms({ payInstructions, requisites, city }: { payInstructions: string; requisites: string; city: string }) {
  const [pay, setPay] = useState(payInstructions);
  const [req, setReq] = useState(requisites);
  const [c, setC] = useState(city);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const [a, b] = await Promise.all([updateBotSettingsAction({ payInstructions: pay }), updateCompanyAction({ requisites: req, city: c })]);
      const err = [a, b].find((r) => !r.ok);
      setMsg(err && !err.ok ? { ok: false, text: err.fields ? Object.values(err.fields)[0] : err.error } : { ok: true, text: "Сохранено" });
    });
  };

  return (
    <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="field">
        <label htmlFor="pay">Как оплатить — текст под QR (или вместо него, если QR не загружен)</label>
        <textarea id="pay" className="textarea" value={pay} onChange={(e) => setPay(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="req">Реквизиты Арендодателя в договоре</label>
        <textarea id="req" className="textarea" value={req} onChange={(e) => setReq(e.target.value)} placeholder="ООО «Велибери», ИНН …, ОГРН …, в лице генерального директора …, действующего на основании Устава" />
      </div>
      <div className="field">
        <label htmlFor="city">Город договора</label>
        <input id="city" className="input" value={c} onChange={(e) => setC(e.target.value)} />
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <button className="btn btn-dark" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить"}</button>
        {msg && <span className={msg.ok ? "tiny-green" : "field-error"} style={{ fontSize: 13 }}>{msg.text}</span>}
      </div>
    </form>
  );
}
