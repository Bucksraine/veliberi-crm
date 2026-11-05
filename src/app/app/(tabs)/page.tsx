import Link from "next/link";
import { BatteryWarning, ChevronRight, Clock, FileText, LifeBuoy, MapPin, Navigation, Phone, Satellite, ShieldCheck, Wrench } from "lucide-react";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { courierAccount } from "@/lib/payments";
import { companySettings } from "@/lib/settings";
import { BREAKDOWN_KINDS, rangeKm } from "@/lib/rider";
import { agoText, daysText, fmtDayMonthLong } from "@/lib/dates";
import { rub } from "@/lib/money";
import { AppMap, type AppMarker } from "../AppMap";
import { GuardButton } from "./GuardButton";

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

function MapButtons() {
  return (
    <div className="m-map-btns">
      <Link href="/app/profile" className="m-fab logo" aria-label="Профиль">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo.svg" alt="Велибери" />
      </Link>
      <Link href="/app/help" className="m-fab" aria-label="Помощь">
        <LifeBuoy size={22} aria-hidden />
      </Link>
    </div>
  );
}

/** Курьер с арендой — как экран аренды в самокатах: карта, шторка с байком, действия, оплата. */
async function RiderHome({ me, acc }: { me: Me; acc: Acc }) {
  const c = acc.contract!;
  const bike = c.bike;
  const [ticket, card] = await Promise.all([
    db.serviceTicket.findFirst({ where: { clientId: me.id, status: { in: ["NEW", "IN_PROGRESS"] } }, orderBy: { createdAt: "desc" } }),
    db.paymentCard.findFirst({ where: { clientId: me.id, isDefault: true } }),
  ]);
  const km = rangeKm(bike.battery, bike.bikeModel?.rangeKm);
  const cell = bike.battery < 15 ? "crit" : bike.battery < 35 ? "low" : "";
  const alarm = bike.guard && bike.guardAlarmAt && Date.now() - bike.guardAlarmAt.getTime() < 3600_000;
  const markers: AppMarker[] = [{ lat: bike.lat, lng: bike.lng, label: bike.code, kind: bike.locked ? "bike-locked" : acc.debt ? "bike-debt" : "bike" }];

  return (
    <>
      <div className="m-hero-map">
        <AppMap markers={markers} />
        <MapButtons />
      </div>

      <div className="m-sheet">
        {alarm ? (
          <div className="m-strip red" role="alert"><span>Тревога: байк сдвинулся на охране</span></div>
        ) : bike.locked ? (
          <div className="m-strip red" role="alert"><span>Запуск заблокирован</span><span>долг {rub(acc.debt)}</span></div>
        ) : acc.debt > 0 ? (
          <div className="m-strip amber" role="alert">
            <span>Аренда просрочена</span>
            <span>{acc.blockAt && acc.blockAt > new Date() ? `блок через ${hoursLeft(acc.blockAt)} ч` : daysText(acc.debtDays)}</span>
          </div>
        ) : null}

        <div className="m-body" style={{ paddingTop: 16 }}>
          <div className="m-row" style={{ alignItems: "flex-start" }}>
            <div style={{ minWidth: 0 }}>
              <div className="m-sub">Привет, {firstName(me.fullName)}</div>
              <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: -0.6, lineHeight: 1.15 }}>{bike.bikeModel?.name ?? "Электробайк"}</div>
            </div>
            <span className="m-plate">{bike.code}</span>
          </div>

          <div className="m-row" style={{ flexWrap: "wrap", justifyContent: "flex-start", gap: 14 }}>
            <span className="m-battery">
              <span className={`cell ${cell}`}><i style={{ width: `${bike.battery}%` }} /><b>{bike.battery}%</b></span>
              ~{km} км
            </span>
            <span style={{ flex: 1 }} />
            {bike.guard && <span className="m-pill green"><ShieldCheck size={14} aria-hidden /> охрана</span>}
            <span className="m-pill"><Satellite size={14} aria-hidden /> {agoText(bike.gpsUpdatedAt).replace(" назад", "")}</span>
          </div>

          <div className="m-photo-stage">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="m-photo" src={bike.bikeModel?.image ?? "/bikes/moped.png"} alt={bike.bikeModel?.name ?? "Электробайк"} />
          </div>

          {bike.battery < 25 && (
            <div className="m-card raised" style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14 }}>
              <span className="m-ico amber"><BatteryWarning size={22} aria-hidden /></span>
              <span className="m-sub" style={{ color: "var(--a-text)" }}>Заряда хватит примерно на {km} км. Поставьте второй аккумулятор из комплекта.</span>
            </div>
          )}

          <div className="m-actions" style={{ gridAutoFlow: "row", gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
            <GuardButton on={bike.guard} disabled={bike.locked} />
            <Link href="/app/breakdown" className={`m-action${ticket ? " warn" : ""}`}>
              <Wrench size={26} aria-hidden />
              {ticket ? "Ремонт" : "Поломка"}
            </Link>
            <Link href="/app/help" className="m-action">
              <LifeBuoy size={26} aria-hidden />
              Помощь
            </Link>
          </div>

          {ticket && (
            <div className="m-card raised" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <span className="m-ico amber"><Wrench size={20} aria-hidden /></span>
              <span style={{ flex: 1 }}>
                <b style={{ display: "block" }}>Заявка на ремонт принята</b>
                <span className="m-sub">{BREAKDOWN_KINDS[ticket.kind]} · механик свяжется с вами в течение 15 минут</span>
              </span>
            </div>
          )}

          <Link href="/app/pay" className="m-card" style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="m-sub" style={{ display: "block" }}>{acc.debt > 0 ? "Долг по аренде" : "Следующий платёж"}</span>
              <span style={{ fontSize: 24, fontWeight: 800, letterSpacing: -0.5, color: acc.debt > 0 ? "var(--a-red)" : undefined }}>
                {acc.debt > 0 ? rub(acc.debt) : acc.nextDue ? rub(acc.nextDue.amount) : "—"}
              </span>
              <span className="m-sub" style={{ display: "block" }}>
                {acc.debt > 0
                  ? `Просрочка ${daysText(acc.debtDays)}`
                  : acc.nextDue
                    ? `${fmtDayMonthLong(acc.nextDue.date)}${me.autopay && card ? ` · автоплатёж •••• ${card.last4}` : ""}`
                    : ""}
              </span>
            </span>
            <ChevronRight size={22} color="var(--a-text-3)" aria-hidden />
          </Link>

          <a href={`/api/contracts/${c.id}/docx`} className="m-card tight">
            <span className="m-item">
              <span className="m-ico"><FileText size={20} aria-hidden /></span>
              <span className="grow"><b>Договор № {c.number}</b><span>{c.kit}</span></span>
              <ChevronRight size={20} color="var(--a-text-3)" aria-hidden />
            </span>
          </a>
        </div>

        {acc.debt > 0 && (
          <div className="m-sticky">
            <Link href="/app/pay" className="m-btn">Оплатить {rub(acc.payNow)}</Link>
          </div>
        )}
      </div>
    </>
  );
}

/** Новичок: точки на карте, как взять байк, каталог. Без записи — просто приехать на точку. */
async function ExploreHome({ me }: { me: Me }) {
  const [points, model, company, week] = await Promise.all([
    db.rentalPoint.findMany({
      where: { active: true },
      orderBy: { sortOrder: "asc" },
      include: { _count: { select: { bikes: { where: { status: "STOCK" } } } } },
    }),
    db.bikeModel.findFirst({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    companySettings(),
    db.tariff.findFirst({ where: { code: "week", active: true } }),
  ]);
  const markers: AppMarker[] = points.map((p) => ({ lat: p.lat, lng: p.lng, label: p.name.replace(/^Велибери ·\s*/, ""), kind: "point" }));

  return (
    <>
      <div className="m-hero-map">
        <AppMap markers={markers} />
        <MapButtons />
      </div>
      <div className="m-sheet">
        <div className="m-body" style={{ paddingTop: 18 }}>
          <div>
            <div className="m-sub">Привет, {firstName(me.fullName)}</div>
            <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: -0.6, lineHeight: 1.15 }}>Электробайк для работы — сегодня</div>
          </div>

          {model && (
            <Link href={`/app/bikes/${model.id}`} className="m-card" style={{ gap: 6 }}>
              <div className="m-photo-stage">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="m-photo" src={model.image} alt={model.name} />
              </div>
              <div className="m-row">
                <span>
                  <b style={{ fontSize: 18 }}>{model.name}</b>
                  <span className="m-sub" style={{ display: "block" }}>до {model.rangeKm} км · 2 аккумулятора в комплекте</span>
                </span>
                {week && <span className="m-pill green">от {rub(week.price)}/нед</span>}
              </div>
            </Link>
          )}

          <div className="m-card">
            <b style={{ fontSize: 18 }}>Как взять байк</b>
            <div className="m-steps">
              <div className="m-step"><div><b>Приезжайте на точку</b><span>В часы работы, без записи. Возьмите паспорт.</span></div></div>
              <div className="m-step"><div><b>Подпишите договор</b><span>Оформление занимает около 10 минут.</span></div></div>
              <div className="m-step"><div><b>Забирайте комплект</b><span>Байк, 2 аккумулятора и зарядка. Оплата — в приложении.</span></div></div>
            </div>
          </div>

          <h2 className="m-section-title">Точки выдачи</h2>
          <div className="m-card tight">
            {points.map((p) => (
              <div key={p.id} className="m-item" style={{ alignItems: "flex-start" }}>
                <span className="m-ico green"><MapPin size={20} aria-hidden /></span>
                <span className="grow">
                  <b>{p.name.replace(/^Велибери ·\s*/, "")}</b>
                  <span>{p.address}</span>
                  <span style={{ display: "flex", alignItems: "center", gap: 6 }}><Clock size={13} aria-hidden /> {p.hours}{p._count.bikes ? ` · свободно ${p._count.bikes}` : ""}</span>
                  <span style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <a className="m-btn sm" href={`https://yandex.ru/maps/?rtext=~${p.lat},${p.lng}&rtt=auto`} target="_blank" rel="noreferrer">
                      <Navigation size={16} aria-hidden /> Маршрут
                    </a>
                    {(p.phone || company.hotline) && (
                      <a className="m-btn sm dark" href={`tel:${(p.phone || company.hotline).replace(/[^\d+]/g, "")}`}>
                        <Phone size={16} aria-hidden /> Позвонить
                      </a>
                    )}
                  </span>
                </span>
              </div>
            ))}
            {!points.length && <div className="m-item"><span className="m-sub">Точки скоро появятся</span></div>}
          </div>
        </div>
      </div>
    </>
  );
}
