import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft, Clock, MapPin, Navigation, Phone } from "lucide-react";
import { db } from "@/lib/db";
import { companySettings } from "@/lib/settings";
import { periodWords } from "@/lib/billing-words";
import { rub } from "@/lib/money";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const m = await db.bikeModel.findUnique({ where: { id: Number((await params).id) || 0 } });
  return { title: m?.name ?? "Электробайк" };
}

export default async function BikeModelPage({ params }: Params) {
  const id = Number((await params).id);
  const [m, tariffs, points, company] = await Promise.all([
    db.bikeModel.findUnique({ where: { id: Number.isInteger(id) ? id : 0 } }),
    db.tariff.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    db.rentalPoint.findMany({
      where: { active: true },
      orderBy: { sortOrder: "asc" },
      include: { _count: { select: { bikes: { where: { status: "STOCK", bikeModelId: Number.isInteger(id) ? id : 0 } } } } },
    }),
    companySettings(),
  ]);
  if (!m) notFound();

  const specs = [
    ["Запас хода", `до ${m.rangeKm} км`],
    ["Скорость", `${m.speedKmh} км/ч`],
    ["Аккумулятор", m.battery],
    ["Мотор", `${m.motorW} Вт`],
    ["Вес", `${m.weightKg} кг`],
    ["Нагрузка", `до ${m.maxLoadKg} кг`],
  ];

  return (
    <>
      <header className="m-head">
        <div className="m-head-row">
          <Link href="/app/bikes" className="m-back" aria-label="Назад"><ArrowLeft size={20} aria-hidden /></Link>
        </div>
        <span className="over">{m.tagline}</span>
        <h1>{m.name}</h1>
      </header>
      <div className="m-body">
        <div className="m-photo-stage">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="m-photo" src={m.image} alt={m.name} />
        </div>

        <div className="m-specs">
          {specs.map(([k, v]) => (
            <div key={k} className="m-spec"><span>{k}</span><b>{v}</b></div>
          ))}
        </div>

        <div className="m-card">
          <b style={{ fontSize: 18 }}>В комплекте</b>
          <span className="m-sub" style={{ color: "var(--a-text)" }}>Электробайк, 2 аккумулятора, зарядное устройство</span>
        </div>

        <h2 className="m-section-title">Тарифы</h2>
        <div className="m-card tight">
          {tariffs.map((t) => (
            <div key={t.id} className="m-item">
              <span className="grow"><b>{t.name}</b><span>{periodWords(t.code).per}</span></span>
              <b style={{ fontSize: 20 }}>{rub(t.price)}</b>
            </div>
          ))}
        </div>

        <h2 className="m-section-title">Где взять</h2>
        <span className="m-sub" style={{ padding: "0 4px" }}>Без записи — приезжайте в часы работы с паспортом.</span>
        <div className="m-card tight">
          {points.map((p) => (
            <div key={p.id} className="m-item" style={{ alignItems: "flex-start" }}>
              <span className="m-ico green"><MapPin size={20} aria-hidden /></span>
              <span className="grow">
                <b>{p.name.replace(/^Велибери ·\s*/, "")}</b>
                <span>{p.address}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Clock size={13} aria-hidden /> {p.hours}{p._count.bikes ? ` · свободно ${p._count.bikes}` : " · уточните наличие"}
                </span>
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
        </div>
      </div>
    </>
  );
}
