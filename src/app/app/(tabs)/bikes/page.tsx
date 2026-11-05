import Link from "next/link";
import type { Metadata } from "next";
import { Battery, ChevronRight, Gauge, Route, Weight } from "lucide-react";
import { db } from "@/lib/db";
import { rub } from "@/lib/money";

export const metadata: Metadata = { title: "Велосипеды" };

export default async function BikesCatalog({ searchParams }: { searchParams: Promise<{ point?: string }> }) {
  const { point } = await searchParams;
  const [models, minTariff, selectedPoint] = await Promise.all([
    db.bikeModel.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    db.tariff.findFirst({ where: { active: true, code: "week" } }),
    point ? db.rentalPoint.findUnique({ where: { id: Number(point) || 0 } }) : null,
  ]);
  const q = selectedPoint ? `?point=${selectedPoint.id}` : "";

  return (
    <>
      <header className="m-top">
        <span className="hint">{selectedPoint ? selectedPoint.name : "Каталог"}</span>
        <h1>Выберите велосипед</h1>
      </header>
      <div className="m-body">
        {models.map((m) => (
          <Link key={m.id} href={`/app/bikes/${m.id}${q}`} className="m-card" style={{ color: "var(--text)" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="m-bike-img" src={m.image} alt={m.name} />
            <div className="m-row">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.4 }}>{m.name}</div>
                <div className="m-sub">{m.tagline}</div>
              </div>
              <ChevronRight size={22} color="var(--muted)" aria-hidden />
            </div>
            <div className="m-specs">
              <div className="m-stat"><span><Gauge size={12} aria-hidden /> Скорость</span><b>{m.speedKmh} км/ч</b></div>
              <div className="m-stat"><span><Route size={12} aria-hidden /> Запас</span><b>{m.rangeKm} км</b></div>
              <div className="m-stat"><span><Battery size={12} aria-hidden /> Мотор</span><b>{m.motorW} Вт</b></div>
              <div className="m-stat"><span><Weight size={12} aria-hidden /> Вес</span><b>{m.weightKg} кг</b></div>
            </div>
            {minTariff && <div className="m-sub">от <b style={{ color: "var(--text)", fontSize: 16 }}>{rub(minTariff.price)}</b> в неделю</div>}
          </Link>
        ))}
        {!models.length && <div className="empty">Каталог скоро появится</div>}
      </div>
    </>
  );
}
