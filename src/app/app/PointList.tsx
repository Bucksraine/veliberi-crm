import { Clock, MapPin, Navigation, Phone } from "lucide-react";

export type PointRow = {
  id: number;
  name: string;
  address: string;
  hours: string;
  phone: string;
  lat: number;
  lng: number;
  comingSoon: boolean;
  free?: number;
};

const tel = (p: string) => `tel:${p.replace(/[^\d+]/g, "")}`;
export const pointName = (n: string) => n.replace(/^Велибери ·\s*/, "");

/** Список точек выдачи: адрес, часы, свободные байки, маршрут и звонок. Будущие точки — с пометкой. */
export function PointList({ points, hotline, showFree = false }: { points: PointRow[]; hotline: string; showFree?: boolean }) {
  return (
    <div className="m-card tight">
      {points.map((p) => {
        const phone = p.phone || hotline;
        return (
          <div key={p.id} className="m-item" style={{ alignItems: "flex-start", opacity: p.comingSoon ? 0.75 : 1 }}>
            <span className={`m-ico ${p.comingSoon ? "" : "green"}`}><MapPin size={20} aria-hidden /></span>
            <span className="grow">
              <b style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {pointName(p.name)}
                {p.comingSoon ? <span className="m-pill amber" style={{ fontSize: 11, padding: "3px 8px" }}>скоро открытие</span> : null}
              </b>
              {!p.comingSoon && p.address && <span>{p.address}</span>}
              {!p.comingSoon && (p.hours || (showFree && !!p.free)) && (
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {p.hours && <><Clock size={13} aria-hidden /> {p.hours}</>}
                  {showFree && p.free ? `${p.hours ? " · " : ""}свободно ${p.free}` : ""}
                </span>
              )}
              {p.comingSoon ? (
                <span>Точка скоро заработает — сообщим в приложении</span>
              ) : (
                <span style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <a className="m-btn sm" href={`https://yandex.ru/maps/?rtext=~${p.lat},${p.lng}&rtt=auto`} target="_blank" rel="noreferrer">
                    <Navigation size={16} aria-hidden /> Маршрут
                  </a>
                  {phone && (
                    <a className="m-btn sm dark" href={tel(phone)}>
                      <Phone size={16} aria-hidden /> Позвонить
                    </a>
                  )}
                </span>
              )}
            </span>
          </div>
        );
      })}
      {!points.length && (
        <div className="m-item">
          <span className="m-sub">Точки скоро появятся</span>
        </div>
      )}
    </div>
  );
}
