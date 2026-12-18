"use client";

import { useOptimistic, useTransition } from "react";
import { updateBotSettingsAction } from "../actions";

type Keys = "remindBefore" | "remindOnDay" | "remindOverdue" | "notifyAdmin";
type Settings = Record<Keys, boolean> & { sendHour: number; adminDebtDays: number };

export function BotRules({ settings }: { settings: Settings }) {
  const [state, setOptimistic] = useOptimistic(settings, (s, patch: Partial<Settings>) => ({ ...s, ...patch }));
  const [, start] = useTransition();
  const save = (patch: Partial<Settings>) =>
    start(async () => {
      setOptimistic(patch);
      await updateBotSettingsAction(patch);
    });

  const rules: { key: Keys; title: string; hint: string }[] = [
    { key: "remindBefore", title: "За день до оплаты", hint: "Напоминание с суммой к оплате" },
    { key: "remindOnDay", title: "В день оплаты", hint: `После ${state.sendHour}:00 МСК` },
    { key: "remindOverdue", title: "При просрочке", hint: "Каждый день, пока долг не закрыт" },
    { key: "notifyAdmin", title: "Сообщать администратору", hint: `Если долг больше ${state.adminDebtDays} дней` },
  ];

  return (
    <>
      {rules.map((r) => (
        <div className="rule" key={r.key}>
          <div className="t">
            <b>{r.title}</b>
            <span>{r.hint}</span>
          </div>
          <button type="button" role="switch" aria-checked={state[r.key]} aria-label={r.title} className="switch" onClick={() => save({ [r.key]: !state[r.key] })}>
            <span />
          </button>
        </div>
      ))}
      <div className="rule">
        <div className="t">
          <b>Время рассылки</b>
          <span>Раньше этого часа плановые напоминания не отправляются (МСК)</span>
        </div>
        <select className="select" style={{ width: 96, flexShrink: 0 }} value={state.sendHour} onChange={(e) => save({ sendHour: Number(e.target.value) })} aria-label="Время рассылки">
          {Array.from({ length: 17 }, (_, i) => i + 6).map((h) => <option key={h} value={h}>{h}:00</option>)}
        </select>
      </div>
    </>
  );
}
