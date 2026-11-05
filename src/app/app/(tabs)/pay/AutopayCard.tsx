"use client";

import { useOptimistic, useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { removeCardAction, setAutopayAction } from "../../actions";

export function AutopayCard({ on, cardMask }: { on: boolean; cardMask: string | null }) {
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
          <b style={{ display: "block", fontSize: 15 }}>Автоплатёж</b>
          <span className="m-sub">{cardMask ? `Карта ${cardMask}` : "Сохраните карту при оплате"}</span>
        </span>
        <button type="button" role="switch" aria-checked={state} aria-label="Автоплатёж" className="switch" onClick={toggle} disabled={pending || !cardMask}>
          <span />
        </button>
      </div>
      <span className="m-sub" style={{ lineHeight: 1.45 }}>
        В день оплаты спишем аренду с карты сами. Если списание не пройдёт — напомним в Telegram.
      </span>
      {cardMask && (
        <button type="button" className="m-link" style={{ alignSelf: "flex-start", color: "var(--red-700)" }} disabled={pending} onClick={() => confirm("Отвязать карту? Автоплатёж выключится.") && start(async () => void (await removeCardAction()))}>
          Отвязать карту
        </button>
      )}
      {error && <div className="m-error">{error}</div>}
    </section>
  );
}
