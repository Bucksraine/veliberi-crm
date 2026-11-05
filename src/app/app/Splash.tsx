import { LOGO } from "@/lib/logoArt";
import { SplashController } from "./SplashController";

const KEY = "vb_splash_seen";

/**
 * Заставка при входе на векторном логотипе (рендерится на сервере — без лишнего JS):
 * байк газует, языки пламени вытягиваются в шлейф, байк уходит с размытием движения,
 * по надписи пробегает блик. Показывается раз за запуск; решение — инлайн-скрипт до отрисовки.
 */
export function Splash() {
  const { w, h, band, flamesCut, bike, text } = LOGO;
  return (
    <>
      <script
        dangerouslySetInnerHTML={{
          __html: `try{if(!sessionStorage.getItem("${KEY}")&&!matchMedia("(prefers-reduced-motion: reduce)").matches)document.documentElement.classList.add("vb-splash")}catch(e){}`,
        }}
      />
      <div className="m-splash" aria-hidden>
        <svg className="m-splash-svg" viewBox={`0 0 ${w} ${h}`}>
          <defs>
            <symbol id="vb-bike" viewBox={`0 0 ${w} ${h}`}>
              <path fillRule="evenodd" fill="#0D0F0D" d={bike.base} />
              <path fillRule="evenodd" fill="#5CC85A" d={bike.green} />
            </symbol>
            <clipPath id="vb-clip-flames"><rect x="0" y="0" width={flamesCut} height={band} /></clipPath>
            <clipPath id="vb-clip-moto"><rect x={flamesCut - 6} y="0" width={w} height={band} /></clipPath>
            <filter id="vb-motion" x="-60%" y="-10%" width="220%" height="120%">
              <feGaussianBlur stdDeviation="70 0" />
            </filter>
            {/* Блик только по буквам, не по чёрной подложке надписи */}
            <mask id="vb-text-mask">
              <path fillRule="evenodd" fill="#fff" d={text.white} />
              <path fillRule="evenodd" fill="#fff" d={text.green} />
            </mask>
            <linearGradient id="vb-shine" x1="0" x2="1">
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#fff" stopOpacity="0.55" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
          </defs>

          <g className="vb-text">
            <path fillRule="evenodd" fill="#0D0F0D" d={text.base} />
            <path fillRule="evenodd" fill="#5CC85A" d={text.green} />
            <path fillRule="evenodd" fill="#FFFFFF" d={text.white} />
            <g mask="url(#vb-text-mask)">
              <rect className="vb-shine" x={-w * 0.4} y={band - 40} width={w * 0.35} height={h - band + 80} fill="url(#vb-shine)" />
            </g>
          </g>

          {/* Размытая копия — проявляется только на разгоне */}
          <g className="vb-bike vb-bike-blur" filter="url(#vb-motion)">
            <use href="#vb-bike" width={w} height={h} />
          </g>
          <g className="vb-bike vb-bike-main">
            <g className="vb-flames" clipPath="url(#vb-clip-flames)">
              <use href="#vb-bike" width={w} height={h} />
            </g>
            <g clipPath="url(#vb-clip-moto)">
              <use href="#vb-bike" width={w} height={h} />
            </g>
          </g>
        </svg>
      </div>
      <SplashController storageKey={KEY} />
    </>
  );
}
