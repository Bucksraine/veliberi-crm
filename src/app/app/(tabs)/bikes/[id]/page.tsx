import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { RequestForm } from "./RequestForm";

type Params = { params: Promise<{ id: string }>; searchParams: Promise<{ point?: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const m = await db.bikeModel.findUnique({ where: { id: Number((await params).id) || 0 } });
  return { title: m?.name ?? "Велосипед" };
}

export default async function BikeModelPage({ params, searchParams }: Params) {
  const me = await requireCourier();
  const id = Number((await params).id);
  const { point } = await searchParams;
  const [m, tariffs, points, activeRequest, activeContract] = await Promise.all([
    db.bikeModel.findUnique({ where: { id: Number.isInteger(id) ? id : 0 } }),
    db.tariff.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    db.rentalPoint.findMany({
      where: { active: true },
      orderBy: { sortOrder: "asc" },
      include: { _count: { select: { bikes: { where: { status: "STOCK", bikeModelId: Number.isInteger(id) ? id : 0 } } } } },
    }),
    db.rentalRequest.findFirst({ where: { clientId: me.id, status: "NEW" } }),
    db.contract.findFirst({ where: { clientId: me.id, status: "ACTIVE" } }),
  ]);
  if (!m) notFound();

  const specs = [
    ["Максимальная скорость", `${m.speedKmh} км/ч`],
    ["Запас хода", `до ${m.rangeKm} км`],
    ["Батарея", m.battery],
    ["Мотор", `${m.motorW} Вт`],
    ["Вес", `${m.weightKg} кг`],
    ["Нагрузка", `до ${m.maxLoadKg} кг`],
  ];

  return (
    <>
      <header className="m-top" style={{ paddingBottom: 18 }}>
        <Link href={`/app/bikes${point ? `?point=${point}` : ""}`} className="m-icon-btn" aria-label="Назад"><ArrowLeft size={20} aria-hidden /></Link>
        <div>
          <span className="hint">{m.tagline}</span>
          <h1>{m.name}</h1>
        </div>
      </header>
      <div className="m-body">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="m-bike-img" src={m.image} alt={m.name} style={{ background: "#fff", border: "1px solid var(--border)" }} />
        <section className="m-card" aria-label="Характеристики">
          <b style={{ fontSize: 16 }}>Характеристики</b>
          <div className="m-specs">
            {specs.map(([k, v]) => (
              <div key={k} className="m-stat"><span>{k}</span><b style={{ fontSize: 15 }}>{v}</b></div>
            ))}
          </div>
        </section>
        {activeContract ? (
          <div className="m-banner ok"><div className="t"><div><b>У вас уже есть байк</b><span>Он на главном экране.</span></div></div></div>
        ) : activeRequest ? (
          <div className="m-banner ok"><div className="t"><div><b>Заявка уже отправлена</b><span>Менеджер свяжется с вами. Статус — на главном экране.</span></div></div></div>
        ) : (
          <RequestForm
            modelId={m.id}
            tariffs={tariffs.map((t) => ({ id: t.id, name: t.name, price: t.price, code: t.code }))}
            points={points.map((p) => ({ id: p.id, name: p.name, address: p.address, free: p._count.bikes }))}
            initialPoint={Number(point) || undefined}
          />
        )}
      </div>
    </>
  );
}
