"use client";

import { useEffect } from "react";

const KEY = "vb_splash_seen";

/**
 * Заставка при входе — анимируется сам логотип: мотоцикл газует, языки пламени из логотипа
 * вытягиваются в шлейф скорости, байк уезжает, за ним остаётся след, надпись остаётся на месте.
 * Показывается раз за запуск приложения; решение принимает инлайн-скрипт до отрисовки страницы.
 */
export function Splash() {
  useEffect(() => {
    const root = document.documentElement;
    if (!root.classList.contains("vb-splash")) return;
    try {
      sessionStorage.setItem(KEY, "1");
    } catch {
      /* приватный режим — просто покажем заставку */
    }
    const t = setTimeout(() => root.classList.remove("vb-splash"), 2100);
    return () => clearTimeout(t);
  }, []);

  return (
    <>
      <script
        // Выполняется до первой отрисовки: включает заставку, если её ещё не показывали.
        dangerouslySetInnerHTML={{
          __html: `try{if(!sessionStorage.getItem("${KEY}")&&!matchMedia("(prefers-reduced-motion: reduce)").matches)document.documentElement.classList.add("vb-splash")}catch(e){}`,
        }}
      />
      <div className="m-splash" aria-hidden>
        <div className="m-splash-logo">
          <div className="m-splash-road">
            {/* След: тот же байк из логотипа, тающий позади */}
            <div className="m-splash-bike m-ghost m-ghost-2"><BikeLayers /></div>
            <div className="m-splash-bike m-ghost m-ghost-1"><BikeLayers /></div>
            <div className="m-splash-bike"><BikeLayers /></div>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="m-splash-text" src="/brand/logo-text.png" alt="" />
        </div>
      </div>
    </>
  );
}

/** Байк из логотипа двумя слоями: пламя (тянется) и мотоцикл. Пропорции — как в исходнике 473×127. */
function BikeLayers() {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="m-flames" src="/brand/logo-flames.png" alt="" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="m-moto" src="/brand/logo-moto.png" alt="" />
    </>
  );
}
