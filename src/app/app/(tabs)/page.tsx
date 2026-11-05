import Link from "next/link";
import { AlertTriangle, BatteryMedium, ChevronRight, Clock, FileText, Lock, MapPin, Navigation, Send, ShieldCheck, Zap } from "lucide-react";
import { botLink } from "@/lib/bot/messages";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { courierAccount } from "@/lib/payments";
import { agoText, daysText, fmtDayMonthLong } from "@/lib/dates";
import { rub } from "@/lib/money";
import { AppMap, type AppMarker } from "../AppMap";
import { PayLink } from "./PayLink";

const firstName = (n: string) => {
  const p = n.trim().split(/\s+/);
  return p.length >= 3 ? p[1] : p[0];
};

export default async function AppHome() {
  const me = await requireCourier();
  const acc = await courierAccount(me.id);
  return acc.contract ? <RiderHome me={me} acc={acc} /> : <ExploreHome me={me} />;
}

type Me = Awaited<ReturnType<typeof requireCourier>>;
type Acc = Awaited<ReturnType<typeof courierAccount>>;

function hoursLeft(d: Date) {
  return Math.max(0, Math.ceil((d.getTime() - Date.now()) / 3600_000));
}

/** Курьер с арендой: байк на карте, состояние оплаты, блокировка. */
async function RiderHome({ me, acc }: { me: Me; acc: Acc }) {
  const c = acc.contract!;
  const bike = c.bike;
  const locked = bike.locked;
  const markers: AppMarker[] = [{ lat: bike.lat, lng: bike.lng, label: bike.code, kind: locked ? "bike-locked" : acc.debt ? "bike-debt" : "bike" }];

  return (
    <>
      <header className="m-top">
        <div className="m-top-row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="logo" src="/logo.png" alt="Велибери" />
          <a className="m-icon-btn" href={botLink(me.botLinkCode)} target="_blank" rel="noreferrer" aria-label="Написать в Telegram"><Send size={20} aria-hidden /></a>
        </div>
        <div>
          <span className="hint">Привет, {firstName(me.fullName)}</span>
          <h1>Ваш байк {bike.code}</h1>
        </div>
      </header>

      <div className="m-body">
        {locked ? (
          <div className="m-banner danger" role="alert">
            <div className="t">
              <Lock size={24} aria-hidden style={{ flex: "0 0 auto" }} />
              <div>
                <b>Запуск заблокирован</b>
                <span>Долг {rub(acc.debt)} · просрочка {daysText(acc.debtDays)}. Оплатите — байк разблокируется сразу.</span>
              </div>
            </div>
            <PayLink className="m-btn white">Оплатить {rub(acc.payNow)}</PayLink>
          </div>
        ) : acc.debt > 0 ? (
          <div className="m-banner warn" role="alert">
            <div className="t">
              <AlertTriangle size={24} aria-hidden style={{ flex: "0 0 auto" }} />
              <div>
                <b>Просрочка {daysText(acc.debtDays)} · {rub(acc.debt)}</b>
                <span>
                  {acc.blockAt && acc.blockAt > new Date()
                    ? `Через ${hoursLeft(acc.blockAt)} ч запуск байка будет заблокирован.`
                    : "Байк будет заблокирован при следующей остановке."}
                </span>
              </div>
            </div>
            <PayLink className="m-btn">Погасить {rub(acc.payNow)}</PayLink>
          </div>
        ) : (
          <div className="m-banner ok">
            <div className="t">
              <ShieldCheck size={24} aria-hidden style={{ flex: "0 0 auto" }} />
              <div>
                <b>Всё оплачено</b>
                <span>
                  {acc.nextDue ? `Следующий платёж ${rub(acc.nextDue.amount)} — ${fmtDayMonthLong(acc.nextDue.date)}.` : ""}
                  {me.autopay && me.cardMask ? ` Спишем автоматически с карты ${me.cardMask}.` : ""}
                </span>
              </div>
            </div>
          </div>
        )}

        <AppMap markers={markers} />

        <section className="m-card" aria-label="Байк">
          <div className="m-row">
            <div>
              <div style={{ fontSize: 13, color: "var(--text-2)" }}>{bike.bikeModel?.name ?? "Электровелосипед"}</div>
              <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: -0.5 }}>{bike.code}</div>
            </div>
            <span className={`status ${locked ? "debt" : acc.debt ? "soon" : "ok"}`}>{locked ? "Заблокирован" : "Активен"}</span>
          </div>
          {bike.bikeModel && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="m-bike-img" src={bike.bikeModel.image} alt={bike.bikeModel.name} style={{ aspectRatio: "16 / 8" }} />
          )}
          <div className="m-stats">
            <div className="m-stat"><span>Заряд</span><b style={{ display: "flex", gap: 4, alignItems: "center" }}><BatteryMedium size={16} aria-hidden />{bike.battery}%</b></div>
            <div className="m-stat"><span>Сегодня</span><b>{Math.round(bike.mileageToday)} км</b></div>
            <div className="m-stat"><span>GPS</span><b style={{ fontSize: 14 }}>{agoText(bike.gpsUpdatedAt).replace(" назад", "")}</b></div>
          </div>
        </section>

        <section className="m-card flat" aria-label="Аренда">
          <Link href="/app/pay" className="m-list-item">
            <span className="m-ico green"><Zap size={20} aria-hidden /></span>
            <span className="grow">
              <b>Тариф «{c.tariff.name}» · {rub(c.price)}</b>
              <span>{acc.nextDue ? `Следующий платёж ${fmtDayMonthLong(acc.nextDue.date)}` : "Оплата"}</span>
            </span>
            <ChevronRight size={18} color="var(--muted)" aria-hidden />
          </Link>
          <a href={`/api/contracts/${c.id}/docx`} className="m-list-item">
            <span className="m-ico"><FileText size={20} aria-hidden /></span>
            <span className="grow">
              <b>Договор № {c.number}</b>
              <span>Скачать DOCX</span>
            </span>
            <ChevronRight size={18} color="var(--muted)" aria-hidden />
          </a>
        </section>
      </div>
    </>
  );
}

/** Новичок: точки выдачи на карте Москвы и путь к аренде. */
async function ExploreHome({ me }: { me: Me }) {
  const [points, request] = await Promise.all([
    db.rentalPoint.findMany({
      where: { active: true },
      orderBy: { sortOrder: "asc" },
      include: { _count: { select: { bikes: { where: { status: "STOCK" } } } } },
    }),
    db.rentalRequest.findFirst({ where: { clientId: me.id, status: "NEW" }, include: { point: true, tariff: true, model: true } }),
  ]);
  const markers: AppMarker[] = points.map((p) => ({ lat: p.lat, lng: p.lng, label: p.name.replace(/^Велибери ·\s*/, ""), kind: "point", href: `/app/bikes?point=${p.id}` }));

  return (
    <>
      <header className="m-top">
        <div className="m-top-row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="logo" src="/logo.png" alt="Велибери" />
        </div>
        <div>
          <span className="hint">Привет, {firstName(me.fullName)}</span>
          <h1>Электровелосипед для работы — за один визит</h1>
        </div>
      </header>

      <div className="m-body">
        {request && (
          <div className="m-banner ok">
            <div className="t">
              <Clock size={24} aria-hidden style={{ flex: "0 0 auto" }} />
              <div>
                <b>Заявка принята</b>
                <span>
                  {request.point.name}, тариф «{request.tariff.name}». Приезжайте с паспортом — менеджер оформит договор за 10 минут.
                </span>
              </div>
            </div>
          </div>
        )}

        <AppMap markers={markers} tall />

        <h2 className="m-h2">Точки выдачи</h2>
        <section className="m-card flat" aria-label="Точки выдачи">
          {points.map((p) => (
            <div key={p.id} className="m-list-item" style={{ alignItems: "flex-start" }}>
              <span className="m-ico dark"><MapPin size={20} aria-hidden /></span>
              <span className="grow">
                <b>{p.name}</b>
                <span>{p.address}</span>
                <span>{p.hours} · {p._count.bikes > 0 ? `свободно: ${p._count.bikes}` : "свободных нет"}</span>
                <span style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <a className="m-btn light sm" href={`https://yandex.ru/maps/?rtext=~${p.lat},${p.lng}&rtt=auto`} target="_blank" rel="noreferrer">
                    <Navigation size={16} aria-hidden /> Маршрут
                  </a>
                  <Link className="m-btn green sm" href={`/app/bikes?point=${p.id}`}>Арендовать</Link>
                </span>
              </span>
            </div>
          ))}
          {!points.length && <div className="empty">Точки скоро появятся</div>}
        </section>

        <Link href="/app/bikes" className="m-card" style={{ flexDirection: "row", alignItems: "center", color: "var(--text)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/bikes/courier.svg" alt="" style={{ width: 96, height: "auto" }} />
          <span style={{ flex: 1 }}>
            <b style={{ fontSize: 16 }}>Наши велосипеды</b>
            <span className="m-sub" style={{ display: "block" }}>Характеристики и тарифы</span>
          </span>
          <ChevronRight size={20} color="var(--muted)" aria-hidden />
        </Link>
      </div>
    </>
  );
}
