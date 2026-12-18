"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Send, Wrench } from "lucide-react";
import { remindAction, returnBikeAction, setBikeServiceAction } from "../../actions";

type Props = { bikeId: number; code: string; status: string; contractId?: number; canRemind: boolean; debtText?: string };

export function BikeActions({ bikeId, code, status, contractId, canRemind, debtText }: Props) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const remind = () =>
    start(async () => {
      const r = await remindAction(contractId!);
      setMsg(
        r.ok
          ? { ok: true, text: r.data?.status === "SENT" ? "Напоминание принято Telegram"
            : ["QUEUED", "RETRY", "SENDING"].includes(r.data?.status ?? "") ? "Напоминание в очереди Telegram"
              : "Результат напоминания доступен в журнале Telegram" }
          : { ok: false, text: r.error },
      );
    });

  const accept = () => {
    const q = debtText ? `Принять ${code} на склад? Договор закроется, долг ${debtText} останется за клиентом.` : `Принять ${code} на склад и закрыть договор?`;
    if (!confirm(q)) return;
    start(async () => {
      const r = await returnBikeAction(bikeId, contractId);
      setMsg(r.ok ? { ok: true, text: `${code} принят на склад` } : { ok: false, text: r.error });
    });
  };

  const service = (on: boolean) =>
    start(async () => {
      const r = await setBikeServiceAction(bikeId, on);
      if (!r.ok) setMsg({ ok: false, text: r.error });
    });

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "flex-end" }}>
        {status === "RENTED" && (
          <>
            {canRemind && (
              <button type="button" className="btn btn-light" onClick={remind} disabled={pending}>
                <Send size={16} aria-hidden /> Напомнить через бота
              </button>
            )}
            <button type="button" className="btn btn-dark" onClick={accept} disabled={pending}>Принять на склад</button>
          </>
        )}
        {status === "STOCK" && (
          <>
            <button type="button" className="btn btn-light" onClick={() => service(true)} disabled={pending}>
              <Wrench size={16} aria-hidden /> В ремонт
            </button>
            <Link href={`/contracts/new?bike=${code}`} className="btn btn-dark">Выдать</Link>
          </>
        )}
        {status === "REVIEW" && <>
          <button type="button" className="btn btn-dark" disabled={pending}
            onClick={() => { if (confirm("Подтвердить, что " + code + " на складе?")) service(false); }}>Подтвердить склад</button>
          <button type="button" className="btn btn-light" disabled={pending} onClick={() => service(true)}>Подтвердить ремонт</button>
          <Link href={"/contracts/import?bike=" + encodeURIComponent(code)} className="btn btn-light">Перенести аренду</Link>
        </>}
        {status === "SERVICE" && (
          <button type="button" className="btn btn-dark" onClick={() => service(false)} disabled={pending}>Вернуть на склад</button>
        )}
      </div>
      {msg && <div className={`alert ${msg.ok ? "ok" : "error"}`} role="status">{msg.text}</div>}
    </div>
  );
}
