"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { setAutopayAction } from "../../actions";

export function AutopayCard({ on, cardLast4 }: { on: boolean; cardLast4: string | null }) {
  const [state, setState] = useOptimistic(on);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggle = () =>
    start(async () => {
      setError(null);
      setState(!state);
      const r = await setAutopayAction(!state);
      if (!r.ok) setError(r.error);
    });

  return (
    <section className="m-card" aria-label="Автоплатёж">
      <div className="m-row">
        <span className="m-ico green"><RefreshCw size={20} aria-hidden /></span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <b style={{ display: "block", fontSize: 16 }}>Автоплатёж</b>
          <span className="m-sub">{cardLast4 ? `С основной карты •••• ${cardLast4}` : "Добавьте карту"}</span>
        </span>
        <button type="button" role="switch" aria-checked={state} aria-label="Автоплатёж" className="m-switch" onClick={toggle} disabled={pending}>
          <span />
        </button>
      </div>
      <span className="m-sub">Спишем аренду в день оплаты — без просрочек и блокировки. Не прошло — напомним в Telegram.</span>
      {error && <div className="m-error">{error}</div>}
      <Link href="/app/cards" className="m-row" style={{ paddingTop: 4, borderTop: "1px solid var(--a-line)" }}>
        <span style={{ fontWeight: 600, paddingTop: 10 }}>Мои карты</span>
        <ChevronRight size={20} color="var(--a-text-3)" aria-hidden style={{ marginTop: 10 }} />
      </Link>
    </section>
  );
}
