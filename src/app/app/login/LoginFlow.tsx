"use client";

import { useEffect, useState, useTransition } from "react";
import { ArrowLeft } from "lucide-react";
import { checkCodeAction, demoLoginAction, registerAction, sendCodeAction } from "../actions";

type Step = "phone" | "code" | "name";

/** Маска ввода: +7 (900) 000-00-00 */
function formatPhone(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("8")) d = "7" + d.slice(1);
  if (!d.startsWith("7")) d = "7" + d;
  d = d.slice(0, 11);
  const p = d.slice(1);
  let out = "+7";
  if (p.length) out += ` (${p.slice(0, 3)}`;
  if (p.length >= 3) out += ")";
  if (p.length > 3) out += ` ${p.slice(3, 6)}`;
  if (p.length > 6) out += `-${p.slice(6, 8)}`;
  if (p.length > 8) out += `-${p.slice(8, 10)}`;
  return out;
}

export function LoginFlow({ demo }: { demo: boolean }) {
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("+7");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [via, setVia] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const go = () => window.location.assign("/app");
  const digits = phone.replace(/\D/g, "");

  const send = () =>
    start(async () => {
      setError(null);
      const r = await sendCodeAction(phone);
      if (!r.ok) return setError(r.error);
      setDemoCode(r.data?.demoCode ?? null);
      setVia(r.data?.via ?? "");
      setCode("");
      setStep("code");
      setResendIn(60);
    });

  const check = (value: string) =>
    start(async () => {
      setError(null);
      const r = await checkCodeAction(phone, value);
      if (!r.ok) return setError(r.error);
      if (r.data?.needName) setStep("name");
      else go();
    });

  const register = () =>
    start(async () => {
      setError(null);
      const r = await registerAction(name, consent);
      if (!r.ok) return setError(r.error);
      go();
    });

  const demoLogin = (kind: "rider" | "debtor" | "guest") =>
    start(async () => {
      const r = await demoLoginAction(kind);
      if (!r.ok) return setError(r.error);
      go();
    });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {step !== "phone" && (
        <button type="button" className="m-link" onClick={() => { setStep("phone"); setError(null); }} style={{ display: "inline-flex", alignItems: "center", gap: 6, alignSelf: "flex-start" }}>
          <ArrowLeft size={16} aria-hidden /> Изменить номер
        </button>
      )}

      {step === "phone" && (
        <form onSubmit={(e) => { e.preventDefault(); send(); }} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <h1 style={{ margin: "0 0 4px", fontSize: 24, fontWeight: 800, letterSpacing: -0.5 }}>Вход</h1>
            <span className="m-sub">Пришлём код — по нему вы войдёте или зарегистрируетесь</span>
          </div>
          <div className="m-field">
            <label htmlFor="phone">Номер телефона</label>
            <input id="phone" className="m-input" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(formatPhone(e.target.value))} autoFocus />
          </div>
          {error && <div className="m-error" role="alert">{error}</div>}
          <button className="m-btn green" disabled={pending || digits.length !== 11}>{pending ? "Отправляем…" : "Получить код"}</button>
          {demo && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 8, borderTop: "1px solid var(--divider)" }}>
              <span className="m-sub" style={{ textAlign: "center" }}>Демо-вход</span>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8 }}>
                <button type="button" className="m-btn light sm" style={{ width: "100%" }} onClick={() => demoLogin("rider")} disabled={pending}>Курьер</button>
                <button type="button" className="m-btn light sm" style={{ width: "100%" }} onClick={() => demoLogin("debtor")} disabled={pending}>С долгом</button>
                <button type="button" className="m-btn light sm" style={{ width: "100%" }} onClick={() => demoLogin("guest")} disabled={pending}>Новый</button>
              </div>
            </div>
          )}
        </form>
      )}

      {step === "code" && (
        <form onSubmit={(e) => { e.preventDefault(); check(code); }} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <h1 style={{ margin: "0 0 4px", fontSize: 24, fontWeight: 800, letterSpacing: -0.5 }}>Код из {via === "telegram" ? "Telegram" : "SMS"}</h1>
            <span className="m-sub">Отправили на {phone}</span>
          </div>
          {demoCode && <div className="m-note">Демо-режим: ваш код {demoCode}</div>}
          <input
            className="m-input code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            value={code}
            aria-label="Код"
            autoFocus
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 4);
              setCode(v);
              if (v.length === 4) check(v);
            }}
          />
          {error && <div className="m-error" role="alert">{error}</div>}
          <button className="m-btn green" disabled={pending || code.length !== 4}>{pending ? "Проверяем…" : "Войти"}</button>
          <button type="button" className="m-link" disabled={resendIn > 0 || pending} onClick={send} style={{ alignSelf: "center", opacity: resendIn > 0 ? 0.5 : 1 }}>
            {resendIn > 0 ? `Отправить ещё раз через ${resendIn} с` : "Отправить код ещё раз"}
          </button>
        </form>
      )}

      {step === "name" && (
        <form onSubmit={(e) => { e.preventDefault(); register(); }} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <h1 style={{ margin: "0 0 4px", fontSize: 24, fontWeight: 800, letterSpacing: -0.5 }}>Добро пожаловать!</h1>
            <span className="m-sub">Как к вам обращаться?</span>
          </div>
          <div className="m-field">
            <label htmlFor="name">Имя и фамилия</label>
            <input id="name" className="m-input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          <label className="m-check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            Согласен на обработку персональных данных и получение уведомлений об аренде
          </label>
          {error && <div className="m-error" role="alert">{error}</div>}
          <button className="m-btn green" disabled={pending || name.trim().length < 2 || !consent}>{pending ? "Создаём…" : "Продолжить"}</button>
        </form>
      )}
    </div>
  );
}
