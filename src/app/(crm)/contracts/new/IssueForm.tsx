"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Check, Search, UserRound } from "lucide-react";
import { daysText } from "@/lib/dates";
import { formatContractNumber } from "@/lib/rental-label";
import { rub } from "@/lib/money";
import { issueBikeAction } from "../../actions";

type Props = {
  bikes: { id: number; code: string; model: string }[];
  tariffs: { id: number; code: string; name: string; price: number; periodDays: number }[];
  clients: { id: number; fullName: string; passport: string; phone: string; registrationAddress: string; telegramUsername: string | null; active: boolean }[];
  nextNumber: number;
  today: string;
  company: { requisites: string; city: string };
  gpsDemo: boolean;
  initialClientId?: number;
  initialBikeId?: number;
};

type Done = { contractId: number; number: number; bikeCode: string; clientId: number };

export function IssueForm({ bikes, tariffs, clients, nextNumber, today, company, gpsDemo, initialClientId, initialBikeId }: Props) {
  const pre = clients.find((c) => c.id === initialClientId);
  const [clientId, setClientId] = useState<number | undefined>(pre?.id);
  const [fio, setFio] = useState(pre?.fullName ?? "");
  const [passport, setPassport] = useState(pre?.passport ?? "");
  const [phone, setPhone] = useState(pre?.phone ?? "");
  const [registrationAddress, setRegistrationAddress] = useState(pre?.registrationAddress ?? "");
  const [tg, setTg] = useState(pre?.telegramUsername ? `@${pre.telegramUsername}` : "");
  const [bikeId, setBikeId] = useState<number | undefined>(initialBikeId ?? bikes[0]?.id);
  const [tariffId, setTariffId] = useState<number | undefined>(tariffs.find((t) => t.code === "week")?.id ?? tariffs[0]?.id);
  const [paidNow, setPaidNow] = useState(true);
  const [picker, setPicker] = useState(false);
  const [pq, setPq] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [pending, start] = useTransition();
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!picker) return;
    const close = (e: MouseEvent) => !pickerRef.current?.contains(e.target as Node) && setPicker(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [picker]);

  const bike = bikes.find((b) => b.id === bikeId);
  const tariff = tariffs.find((t) => t.id === tariffId);
  const found = useMemo(() => {
    const q = pq.trim().toLowerCase();
    const d = q.replace(/\D/g, "");
    return clients
      .filter((c) => !q || c.fullName.toLowerCase().includes(q) || (d.length >= 3 && c.phone.replace(/\D/g, "").includes(d)))
      .sort((a, b) => Number(a.active) - Number(b.active))
      .slice(0, 8);
  }, [pq, clients]);

  const pick = (c: Props["clients"][number]) => {
    setClientId(c.id);
    setFio(c.fullName);
    setPassport(c.passport);
    setPhone(c.phone);
    setRegistrationAddress(c.registrationAddress);
    setTg(c.telegramUsername ? `@${c.telegramUsername}` : "");
    setPicker(false);
    setErrors({});
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await issueBikeAction({ clientId, fullName: fio, passport, phone, registrationAddress, telegramUsername: tg, bikeId: bikeId ?? 0, tariffId: tariffId ?? 0, paidNow, method: "cash" });
      if (!r.ok) {
        setErrors(r.fields ?? {});
        setError(r.error);
        return;
      }
      setErrors({});
      setDone(r.data!);

    });
  };



  const field = (id: string, label: string, value: string, set: (v: string) => void, type = "text", ph?: string) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type={type} className="input" value={value} placeholder={ph} onChange={(e) => set(e.target.value)} aria-invalid={!!errors[id]} disabled={!!done} />
      {errors[id] && <span className="field-error">{errors[id]}</span>}
    </div>
  );

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
      <form className="card pad-lg" onSubmit={submit} style={{ flex: "1 1 360px", minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }} noValidate>
        <div ref={pickerRef} style={{ position: "relative" }}>
          <button type="button" className="btn-dashed" onClick={() => setPicker((p) => !p)} disabled={!!done} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
            <UserRound size={16} strokeWidth={2.2} aria-hidden />
            {clientId ? "Другой клиент из базы" : "Взять клиента из базы"}
          </button>
          {picker && (
            <div className="popover" style={{ left: 0, right: 0 }}>
              <div className="search" style={{ marginBottom: 6 }}>
                <Search size={16} aria-hidden />
                <input className="input" placeholder="Имя или телефон" value={pq} onChange={(e) => setPq(e.target.value)} autoFocus aria-label="Поиск клиента" />
              </div>
              {found.map((c) => (
                <button type="button" key={c.id} className="item" onClick={() => pick(c)} style={{ width: "100%", border: "none", background: "none", textAlign: "left" }}>
                  <UserRound size={16} aria-hidden />
                  <span>
                    {c.fullName}
                    <small>{c.phone}{c.active ? " · уже арендует велосипед" : ""}</small>
                  </span>
                </button>
              ))}
              {!found.length && <div className="empty" style={{ padding: 12 }}>Не нашли — заполните данные вручную</div>}
            </div>
          )}
        </div>

        {field("fullName", "ФИО клиента", fio, setFio, "text", "Иванов Сергей Петрович")}
        <div className="grid-2">
          {field("passport", "Паспорт", passport, setPassport, "text", "45 12 345678")}
          {field("phone", "Телефон", phone, setPhone, "tel", "+7 900 000-00-00")}
        </div>
        {field("registrationAddress", "Адрес регистрации", registrationAddress, setRegistrationAddress)}
        {field("telegramUsername", "Telegram курьера", tg, setTg, "text", "@username")}
        <div className="grid-2">
          <div className="field">
            <label htmlFor="bike">Велосипед</label>
            <select id="bike" className="select" value={bikeId ?? ""} onChange={(e) => setBikeId(Number(e.target.value))} disabled={!!done} aria-invalid={!!errors.bikeId}>
              {!bikes.length && <option value="">Нет свободных</option>}
              {bikes.map((b) => <option key={b.id} value={b.id}>{b.code} · на складе</option>)}
            </select>
            {errors.bikeId && <span className="field-error">{errors.bikeId}</span>}
          </div>
          <div className="field">
            <label htmlFor="plan">Тариф</label>
            <select id="plan" className="select" value={tariffId ?? ""} onChange={(e) => setTariffId(Number(e.target.value))} disabled={!!done}>
              {tariffs.map((t) => <option key={t.id} value={t.id}>{t.name} · {rub(t.price)}</option>)}
            </select>
          </div>
        </div>

        <div className="checks">
          <span><Check size={16} strokeWidth={2.4} aria-hidden />{gpsDemo ? "Велосипед закрепится за клиентом, GPS начнёт отслеживаться" : "Велосипед закрепится за клиентом"}</span>
          <span><Check size={16} strokeWidth={2.4} aria-hidden />Бот напомнит об оплате за день до срока</span>
          <label>
            <input type="checkbox" checked={paidNow} onChange={(e) => setPaidNow(e.target.checked)} disabled={!!done} />
            Первый платёж {tariff ? rub(tariff.price) : ""} получен при выдаче
          </label>
        </div>

        {error && !Object.keys(errors).length && <div className="alert error" role="alert">{error}</div>}

        {done ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="alert ok" role="status">
              Аренда оформлена, {done.bikeCode} выдан. Договор № {formatContractNumber(done.number)}.
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link href={`/contracts/${done.contractId}?preview=1`} className="btn btn-light">Предпросмотр договора</Link>
              <Link href={`/bikes/${done.bikeCode}`} className="btn btn-light">Карточка {done.bikeCode}</Link>
              <Link href={`/clients/${done.clientId}`} className="btn btn-light">Клиент</Link>
            </div>
          </div>
        ) : (
          <button className="btn btn-dark btn-block" disabled={pending || !bikes.length}>
            <Check size={18} strokeWidth={2.2} color="#5CC85A" aria-hidden />
            {pending ? "Оформляем…" : "Оформить аренду"}
          </button>
        )}
      </form>

      <article aria-label="Данные для договора" className="doc" style={{ flex: "1.3 1 440px", minWidth: 0 }}>
        <span className="badge">Сверка данных перед выдачей</span>
        <div className="title">Договор № {formatContractNumber(done?.number ?? nextNumber)}</div>
        <div className="subtitle">Договор аренды электровелосипеда</div>
        <div className="meta"><span>{company.city}</span><span>{today}</span></div>
        <p>Арендатор <mark>{fio || "—"}</mark></p>
        <p>Паспорт <mark>{passport || "—"}</mark></p>
        <p>Адрес регистрации <mark>{registrationAddress || "—"}</mark></p>
        <p>Телефон <mark>{phone || "—"}</mark></p>
        <p>Велосипед <mark>{bike ? `${bike.code} · ${bike.model}` : "—"}</mark></p>
        <p>Тариф <mark>{tariff ? `${tariff.name} · ${rub(tariff.price)} за ${daysText(tariff.periodDays)}` : "—"}</mark></p>
      </article>
    </div>
  );
}
