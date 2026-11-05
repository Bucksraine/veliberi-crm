import Link from "next/link";
import type { Metadata } from "next";
import { ChevronRight } from "lucide-react";
import { db } from "@/lib/db";
import { rub } from "@/lib/money";

export const metadata: Metadata = { title: "Байки" };

export default async function BikesCatalog() {
  const [models, week] = await Promise.all([
    db.bikeModel.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    db.tariff.findFirst({ where: { active: true, code: "week" } }),
  ]);

  return (
    <>
      <header className="m-head">
        <span className="over">Каталог</span>
        <h1>Наши электробайки</h1>
      </header>
      <div className="m-body">
        {models.map((m) => (
          <Link key={m.id} href={`/app/bikes/${m.id}`} className="m-card">
            <div className="m-photo-stage">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="m-photo" src={m.image} alt={m.name} />
            </div>
            <div className="m-row">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: -0.4 }}>{m.name}</div>
                <div className="m-sub">{m.tagline}</div>
              </div>
              <ChevronRight size={22} color="var(--a-text-3)" aria-hidden />
            </div>
            <div className="m-specs">
              <div className="m-spec"><span>Запас хода</span><b>до {m.rangeKm} км</b></div>
              <div className="m-spec"><span>Скорость</span><b>{m.speedKmh} км/ч</b></div>
            </div>
            {week && <div className="m-sub">от <b style={{ color: "var(--a-text)", fontSize: 18 }}>{rub(week.price)}</b> в неделю · 2 аккумулятора в комплекте</div>}
          </Link>
        ))}
        {!models.length && <div className="m-card"><span className="m-sub">Каталог скоро появится</span></div>}
      </div>
    </>
  );
}
