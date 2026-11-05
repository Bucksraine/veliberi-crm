"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { LifeBuoy, Shield, ShieldCheck, Wrench } from "lucide-react";
import { setGuardAction } from "../actions";

type Key = "guard" | "breakdown" | "help";

// Объяснение при первом нажатии: что это и как работает. Потом кнопка срабатывает сразу.
const INTRO: Record<Key, { icon: React.ReactNode; title: string; points: string[]; cta: string }> = {
  guard: {
    icon: <ShieldCheck size={30} aria-hidden />,
    title: "Охрана байка",
    points: [
      "Оставляете байк у подъезда, пока относите заказ, — включите охрану.",
      "Если байк сдвинут с места, тревога придёт вам и в Велибери.",
      "Включается, только когда байк стоит. Перед поездкой снимите охрану этой же кнопкой.",
    ],
    cta: "Включить охрану",
  },
  breakdown: {
    icon: <Wrench size={30} aria-hidden />,
    title: "Что-то сломалось?",
    points: [
      "Выберите, что случилось, — механик свяжется с вами в течение 15 минут.",
      "Если байк не едет, оставьте его в безопасном месте и включите охрану.",
      "Можно приехать на точку — починим или заменим на месте.",
    ],
    cta: "Сообщить о поломке",
  },
  help: {
    icon: <LifeBuoy size={30} aria-hidden />,
    title: "Помощь",
    points: [
      "Связь с поддержкой Велибери: звонок и чат в Telegram.",
      "Адреса точек с маршрутом.",
      "Ответы на частые вопросы: оплата, аккумуляторы, блокировка, возврат байка.",
    ],
    cta: "Открыть помощь",
  },
};

const seenKey = (k: Key) => `vb_intro_${k}`;
function seen(k: Key) {
  try {
    return localStorage.getItem(seenKey(k)) === "1";
  } catch {
    return false;
  }
}
function markSeen(k: Key) {
  try {
    localStorage.setItem(seenKey(k), "1");
  } catch {
    /* приватный режим — покажем объяснение ещё раз, не страшно */
  }
}

/** Ряд действий под байком: подпись под каждой кнопкой и объяснение при первом нажатии. */
export function RiderActions({ guardOn, guardDisabled, ticketOpen }: { guardOn: boolean; guardDisabled: boolean; ticketOpen: boolean }) {
  const router = useRouter();
  const [guard, setGuard] = useOptimistic(guardOn);
  const [intro, setIntro] = useState<Key | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggleGuard = () =>
    start(async () => {
      setError(null);
      setGuard(!guard);
      const r = await setGuardAction(!guard);
      if (!r.ok) setError(r.error);
    });

  const run = (k: Key) => {
    if (k === "guard") toggleGuard();
    else router.push(k === "breakdown" ? "/app/breakdown" : "/app/help");
  };

  const tap = (k: Key) => {
    // Снятие охраны и уже открытая заявка — без объяснений, курьер знает, что делает.
    if ((k === "guard" && guard) || (k === "breakdown" && ticketOpen) || seen(k)) return run(k);
    setIntro(k);
  };

  const confirm = () => {
    if (!intro) return;
    markSeen(intro);
    const k = intro;
    setIntro(null);
    run(k);
  };

  const i = intro ? INTRO[intro] : null;

  return (
    <>
      <div className="m-actions" style={{ gridAutoFlow: "row", gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
        <button type="button" className="m-action" aria-pressed={guard} onClick={() => tap("guard")} disabled={pending || guardDisabled}>
          {guard ? <ShieldCheck size={26} aria-hidden /> : <Shield size={26} aria-hidden />}
          <span>
            {guard ? "На охране" : "Охрана"}
            <small className="m-action-hint">{guard ? "нажмите, чтобы снять" : "от угона"}</small>
          </span>
        </button>
        <button type="button" className={`m-action${ticketOpen ? " warn" : ""}`} onClick={() => tap("breakdown")}>
          <Wrench size={26} aria-hidden />
          <span>
            {ticketOpen ? "Ремонт" : "Поломка"}
            <small className="m-action-hint">{ticketOpen ? "заявка принята" : "вызвать механика"}</small>
          </span>
        </button>
        <button type="button" className="m-action" onClick={() => tap("help")}>
          <LifeBuoy size={26} aria-hidden />
          <span>
            Помощь
            <small className="m-action-hint">поддержка</small>
          </span>
        </button>
      </div>
      {error && <div className="m-error" role="alert">{error}</div>}

      {i &&
        // Поверх всего экрана, включая нижнее меню (шторка не должна зависеть от слоёв карточек).
        createPortal(
        <div className="m-shell m-sheet-back" onClick={(e) => e.target === e.currentTarget && setIntro(null)}>
          <div className="m-bottom-sheet" role="dialog" aria-modal aria-labelledby="intro-title">
            <span className="m-ico green" style={{ width: 60, height: 60, borderRadius: 18 }}>{i.icon}</span>
            <h2 id="intro-title" style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: -0.5 }}>{i.title}</h2>
            <ul className="m-intro-list">
              {i.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <button className="m-btn" onClick={confirm}>{i.cta}</button>
            <button className="m-btn dark" onClick={() => setIntro(null)}>Не сейчас</button>
          </div>
        </div>,
          document.body,
        )}
    </>
  );
}
