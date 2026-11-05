"use client";

import { useState, useTransition } from "react";
import { rub } from "@/lib/money";
import { periodWords } from "@/lib/billing-words";
import { createRequestAction } from "../../../actions";

type Props = {
  modelId: number;
  tariffs: { id: number; name: string; price: number; code: string }[];
  points: { id: number; name: string; address: string; free: number }[];
  initialPoint?: number;
};

export function RequestForm({ modelId, tariffs, points, initialPoint }: Props) {
  const [tariffId, setTariffId] = useState(tariffs.find((t) => t.code === "week")?.id ?? tariffs[0]?.id);
  const [pointId, setPointId] = useState(points.find((p) => p.id === initialPoint)?.id ?? points[0]?.id);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const tariff = tariffs.find((t) => t.id === tariffId);

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await createRequestAction({ pointId: pointId ?? 0, modelId, tariffId: tariffId ?? 0, comment });
      if (!r.ok) return setError(r.error);
      window.location.assign("/app");
    });

  return (
    <section className="m-card" aria-label="Аренда">
      <b style={{ fontSize: 16 }}>Тариф</b>
      <div className="m-chips" role="radiogroup">
        {tariffs.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={t.id === tariffId} className="m-chip" onClick={() => setTariffId(t.id)}>
            {t.name} · {rub(t.price)}
          </button>
        ))}
      </div>
      {tariff && <div className="m-price">{rub(tariff.price)} <span className="m-sub" style={{ fontSize: 14, fontWeight: 500 }}>{periodWords(tariff.code).per}</span></div>}

      <b style={{ fontSize: 16, marginTop: 4 }}>Где забрать</b>
      <div className="m-options" role="radiogroup">
        {points.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={p.id === pointId} className="m-option" onClick={() => setPointId(p.id)}>
            <span className="grow">
              <b>{p.name}</b>
              <span>{p.address}{p.free > 0 ? ` · свободно ${p.free}` : ""}</span>
            </span>
            <span className="m-radio" />
          </button>
        ))}
      </div>

      <div className="m-field">
        <label htmlFor="comment">Комментарий</label>
        <input id="comment" className="m-input" style={{ fontSize: 15 }} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Когда удобно приехать" />
      </div>
      <span className="m-sub" style={{ lineHeight: 1.45 }}>Возьмите паспорт. На точке оформим договор и выдадим велосипед.</span>
      {error && <div className="m-error">{error}</div>}
      <button className="m-btn green" onClick={submit} disabled={pending || !pointId || !tariffId}>{pending ? "Отправляем…" : "Оставить заявку"}</button>
    </section>
  );
}
