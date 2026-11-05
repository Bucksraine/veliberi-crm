"use client";

import { useState, useTransition } from "react";
import { CreditCard, QrCode, Wallet } from "lucide-react";
import { rub } from "@/lib/money";
import { startPaymentAction } from "../../actions";

type Method = "sbp" | "card" | "saved_card";

export function PayForm({ amount, savedCard }: { amount: number; savedCard: string | null }) {
  const [method, setMethod] = useState<Method>(savedCard ? "saved_card" : "sbp");
  const [save, setSave] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const pay = () =>
    start(async () => {
      setError(null);
      const r = await startPaymentAction(method, save);
      if (!r.ok) return setError(r.error);
      window.location.assign(r.data!.redirect);
    });

  const option = (id: Method, icon: React.ReactNode, title: string, hint: string) => (
    <button type="button" role="radio" aria-checked={method === id} className="m-option" onClick={() => setMethod(id)}>
      <span className="m-ico">{icon}</span>
      <span className="grow"><b>{title}</b><span>{hint}</span></span>
      <span className="m-radio" />
    </button>
  );

  return (
    <section className="m-card" aria-label="Способ оплаты">
      <b style={{ fontSize: 16 }}>Способ оплаты</b>
      <div className="m-options" role="radiogroup">
        {savedCard && option("saved_card", <Wallet size={20} aria-hidden />, `Карта ${savedCard}`, "Сохранённая карта, в одно касание")}
        {option("sbp", <QrCode size={20} aria-hidden />, "СБП", "Из приложения любого банка")}
        {option("card", <CreditCard size={20} aria-hidden />, savedCard ? "Другая карта" : "Банковская карта", "Visa, Mastercard, МИР")}
      </div>
      {method === "card" && (
        <label className="m-check">
          <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
          Сохранить карту и включить автоплатёж — спишем в день оплаты, без просрочек
        </label>
      )}
      {error && <div className="m-error" role="alert">{error}</div>}
      <button className="m-btn green" onClick={pay} disabled={pending}>
        {pending ? "Подождите…" : `Оплатить ${rub(amount)}`}
      </button>
    </section>
  );
}
