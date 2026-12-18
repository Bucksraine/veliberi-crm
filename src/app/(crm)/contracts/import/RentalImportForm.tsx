"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent, type InputHTMLAttributes } from "react";
import { importRentalAction } from "../../actions";
import styles from "./import.module.css";

type Props = {
  bikes: { id: number; code: string }[];
  tariffs: { id: number; code: string; name: string; price: number; periodDays: number }[];
  today: string;
  bikeId?: number;
};

function Field({ name, label, error, ...props }: InputHTMLAttributes<HTMLInputElement> & { name: string; label: string; error?: string }) {
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      <input {...props} id={name} name={name} className="input" aria-invalid={!!error} aria-describedby={error ? `${name}-error` : undefined} />
      {error && <span className="field-error" id={`${name}-error`}>{error}</span>}
    </div>
  );
}

export function RentalImportForm({ bikes, tariffs, today, bikeId }: Props) {
  const router = useRouter();
  const initial = tariffs.find((tariff) => tariff.code === "week") ?? tariffs[0];
  const [price, setPrice] = useState(initial ? String(initial.price) : "");
  const [period, setPeriod] = useState(initial ? String(initial.periodDays) : "");
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const submitting = useRef(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "");
    setError(null);
    setErrors({});
    submitting.current = true;
    start(async () => {
      try {
        const result = await importRentalAction({
          fullName: value("fullName"), passport: value("passport"), phone: value("phone"),
          telegramUsername: value("telegramUsername"),
          bikeId: Number(value("bikeId")), tariffId: Number(value("tariffId")),
          sourceNumber: value("sourceNumber"), startAt: value("startAt"), paidFrom: value("paidFrom"),
          paidThrough: value("paidThrough"), nextChargeAt: value("nextChargeAt"),
          price: Number(value("price")), periodDays: Number(value("periodDays")),
          openingDebt: Number(value("openingDebt")), openingDueAt: value("openingDueAt"),
        });
        if (result.ok && result.data) {
          router.push(`/clients/${result.data.clientId}`);
          return;
        }
        if (!result.ok) {
          setError(result.error);
          setErrors(result.fields ?? {});
        }
      } catch {
        setError("Результат не подтверждён. Проверьте договоры перед повторным переносом.");
      } finally {
        submitting.current = false;
      }
    });
  };

  return (
    <form className="card pad-lg" onSubmit={submit} style={{ maxWidth: 760, width: "100%", display: "flex", flexDirection: "column", gap: 16 }}>
      <h2 className="h2">Арендатор и договор</h2>
      <Field name="fullName" label="ФИО клиента" required maxLength={120} error={errors.fullName} />
      <div className={`grid-2 ${styles.fields}`}>
        <Field name="passport" label="Паспорт" placeholder="Серия и номер" required error={errors.passport} />
        <Field name="phone" label="Телефон" type="tel" required error={errors.phone} />
      </div>
      <div className={`grid-2 ${styles.fields}`}>
        <Field name="sourceNumber" label="Номер бумажного договора" maxLength={80} error={errors.sourceNumber} />
        <Field name="telegramUsername" label="Telegram курьера" placeholder="@username" error={errors.telegramUsername} />
      </div>
      <div className={`grid-2 ${styles.fields}`}>
        <div className="field">
          <label htmlFor="bikeId">Велосипед</label>
          <select className="select" name="bikeId" id="bikeId" defaultValue={bikeId ?? ""} required aria-invalid={!!errors.bikeId}>
            <option value="" disabled>{bikes.length ? "Выберите велосипед" : "Нет свободных велосипедов"}</option>
            {bikes.map((bike) => <option key={bike.id} value={bike.id}>{bike.code}</option>)}
          </select>
          {errors.bikeId && <span className="field-error">{errors.bikeId}</span>}
        </div>
        <Field name="startAt" label="Фактическое начало аренды" type="date" max={today} required error={errors.startAt} />
      </div>
      <h2 className="h2" style={{ marginTop: 4 }}>Тариф и оплата</h2>
      <div className="field">
        <label htmlFor="tariffId">Тариф</label>
        <select className="select" name="tariffId" id="tariffId" defaultValue={initial?.id ?? ""} required aria-invalid={!!errors.tariffId}
          onChange={(event) => {
            const tariff = tariffs.find(({ id }) => id === Number(event.currentTarget.value));
            setPrice(tariff ? String(tariff.price) : "");
            setPeriod(tariff ? String(tariff.periodDays) : "");
          }}>
          {!initial && <option value="">Нет доступных тарифов</option>}
          {tariffs.map((tariff) => <option key={tariff.id} value={tariff.id}>{tariff.name}</option>)}
        </select>
        {errors.tariffId && <span className="field-error">{errors.tariffId}</span>}
      </div>
      <div className={`grid-2 ${styles.fields}`}>
        <Field name="price" label="Сумма за период, ₽" type="number" min={1} step={1} required value={price} onChange={(e) => setPrice(e.target.value)} error={errors.price} />
        <Field name="periodDays" label="Расчётный период, дней" type="number" min={1} max={3660} step={1} required value={period} onChange={(e) => setPeriod(e.target.value)} error={errors.periodDays} />
      </div>
      <div className={`grid-2 ${styles.fields}`}>
        <Field name="paidFrom" label="Оплачено с" type="date" error={errors.paidFrom} />
        <Field name="paidThrough" label="Оплачено по, включительно" type="date" error={errors.paidThrough} />
      </div>
      <div className={`grid-2 ${styles.fields}`}>
        <Field name="openingDebt" label="Текущая задолженность, ₽" type="number" defaultValue={0} min={0} step={1} required error={errors.openingDebt} />
        <Field name="openingDueAt" label="Срок просроченной оплаты (если известен)" type="date" error={errors.openingDueAt} />
      </div>
      <Field name="nextChargeAt" label="Дата следующего начисления" type="date" min={today} required error={errors.nextChargeAt} />
      {error && <div className="alert error" role="alert">{error}</div>}
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 10 }}>
        <Link href="/contracts" className="btn btn-light">Отмена</Link>
        <button className="btn btn-dark" disabled={pending || !bikes.length || !tariffs.length}>
          {pending ? "Переносим…" : "Перенести аренду"}
        </button>
      </div>
    </form>
  );
}
