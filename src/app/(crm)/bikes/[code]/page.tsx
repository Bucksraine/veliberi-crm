import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import { overdueDays } from "@/lib/billing";
import { balanceOf, isDebt } from "@/lib/balance";
import { agoText, dayDiff, daysText, fmtDayMonth, fmtTime, startOfDay } from "@/lib/dates";
import { rub } from "@/lib/money";
import { distanceKm, project, projectPct, WAREHOUSE } from "@/lib/geo";
import { ParkMap } from "@/components/ParkMap";
import { LiveFleetMap } from "@/components/LiveFleetMap";
import { requireSession } from "@/lib/auth";
import { crmArchivePath, crmTilePath, fleetMapBike, fleetSyncLabel } from "@/lib/fleet-map-data";
import { starlineHealth } from "@/lib/starline-sync";
import { GPS_PROVIDER } from "@/lib/gps";
import { rentalNumber } from "@/lib/rental-label";
import { BikeActions } from "./BikeActions";
import { StarlineBikeFacts } from "./StarlineBikeFacts";

type Params = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  return { title: decodeURIComponent((await params).code).toUpperCase() };
}

const DOT: Record<string, string> = { payment: "#2FA24A", reminder: "#2FA24A", overdue: "#C4321F" };

export default async function BikePage({ params }: Params) {
  await requireSession();
  const code = decodeURIComponent((await params).code).toUpperCase();
  const now = new Date();
  const bike = await db.bike.findUnique({
    where: { code },
    include: {
      contracts: { where: { status: "ACTIVE" }, include: { client: true, tariff: true, rentalImport: true, charges: { where: { paidAt: null }, orderBy: { dueAt: "asc" } } } },
      events: { orderBy: { createdAt: "desc" }, take: 8 },
      starlineDevice: true,
      gpsPoints: { where: { recordedAt: { gte: startOfDay(now) } }, orderBy: { recordedAt: "asc" } },
    },
  });
  if (!bike) notFound();

  const sync = GPS_PROVIDER.demo ? null : await starlineHealth();
  const contract = bike.contracts[0];
  const overdue = contract?.charges.filter((c) => isDebt(c, now)) ?? [];
  const balance = balanceOf(overdue);
  const debt = balance.total;
  const next = contract?.charges.find((c) => c.kind === "RENT" && !isDebt(c, now));

  const chip =
    debt > 0
      ? { text: bike.locked ? `Заблокирован · долг ${rub(debt)}` : `Долг ${rub(debt)}`, tone: "debt" }
      : bike.status === "RENTED"
        ? { text: "В аренде", tone: "ok" }
        : bike.status === "SERVICE"
          ? { text: "В ремонте", tone: "soon" }
          : bike.status === "REVIEW" ? { text: "Требует сверки", tone: "soon" } : { text: "На складе", tone: "grey" };

  const facts: { label: string; value: React.ReactNode }[] = contract
    ? [
        { label: "Арендатор", value: <Link href={`/clients/${contract.clientId}`} style={{ color: "inherit" }}>{contract.client.fullName}</Link> },
        { label: "Тариф", value: `${contract.tariff.name} · ${rub(contract.price)}` },
        { label: "Договор", value: <Link href={`/contracts/${contract.id}`} style={{ color: "inherit" }}>
          {contract.rentalImport ? `Бумажный · ${rentalNumber(contract)}` : `${rentalNumber(contract)} от ${fmtDayMonth(contract.startAt)}`}
        </Link> },
        debt > 0
          ? balance.penalties === debt ? { label: "Штрафы к оплате", value: rub(balance.penalties) }
          : { label: "Просрочка", value: overdue[0].kind === "OPENING_BALANCE" && !contract.rentalImport?.openingDueAt
            ? "Перенесённый долг" : daysText(overdueDays(overdue[0].dueAt, now)) }
          : { label: "Следующая оплата", value: next ? `${fmtDayMonth(next.dueAt)} · ${rub(next.amount - next.paid)}`
            : contract.rentalImport && contract.rentalImport.nextChargeAt > now
              ? `${fmtDayMonth(contract.rentalImport.nextChargeAt)} · ${rub(contract.price)}` : "—" },
        { label: "Заряд батареи", value: GPS_PROVIDER.demo ? `${bike.battery}%` : "—" },
        { label: "Пробег за сегодня", value: GPS_PROVIDER.demo ? `${Math.round(bike.mileageToday)} км` : "—" },
      ]
    : [
        { label: "Статус", value: chip.text },
        { label: "Модель", value: bike.model },
        { label: "Заряд батареи", value: GPS_PROVIDER.demo ? `${bike.battery}%` : "—" },
        { label: "Место", value: bike.status === "REVIEW" ? "Не подтверждено" : bike.status === "SERVICE" ? "Ремонт" : `Склад · ${WAREHOUSE.address}` },
      ];

  // Маршрут за сегодня. Подпись старта — «Склад», если день начался у склада.
  const points = GPS_PROVIDER.demo ? bike.gpsPoints.map((p) => project(p.lat, p.lng)) : [];
  const first = GPS_PROVIDER.demo ? bike.gpsPoints[0] : undefined;
  const startAtWarehouse = first && distanceKm(first.lat, first.lng, WAREHOUSE.lat, WAREHOUSE.lng) < 0.3;
  const here = GPS_PROVIDER.demo && bike.lat !== null && bike.lng !== null ? projectPct(bike.lat, bike.lng) : null;
  const wh = projectPct(WAREHOUSE.lat, WAREHOUSE.lng);
  const rented = bike.status === "RENTED";
  const startPct = first ? projectPct(first.lat, first.lng) : wh;

  return (
    <main className="main">
      <div className="page-head">
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <Link href={contract ? `/clients/${contract.clientId}` : "/bikes"} className="link">← {contract ? "Клиенты" : "Велосипеды"}</Link>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h1 className="h1">{bike.code}</h1>
            <span className={`status lg ${chip.tone}`}>{chip.text}</span>
          </div>
        </div>
        <BikeActions
          bikeId={bike.id}
          code={bike.code}
          status={bike.status}
          contractId={contract?.id}
          canRemind={process.env.CRM_REDUCED_RELEASE !== "1" && !!contract && contract.charges.some((c) => dayDiff(now, c.dueAt) <= 1)}
          debtText={debt > 0 ? rub(debt) : undefined}
        />
      </div>

      <div className="row-wrap">
        <section aria-label="Где велосипед" className="card map-card" style={{ flex: "3 1 520px", minWidth: 0 }}>
          {sync ? <>
            <LiveFleetMap bikes={[fleetMapBike(bike, sync, now)]} initialSelected={bike.code} archive={crmArchivePath()} tiles={crmTilePath()} sync={fleetSyncLabel(sync)} now={+now} single />
            <Link href={"/?bike=" + encodeURIComponent(bike.code) + "#fleet-map"} className="link" style={{ display: "inline-block", margin: "4px 10px 8px" }}>
              Открыть на карте парка →
            </Link>
          </> : <ParkMap
            alt={`Карта: маршрут ${bike.code}`}
            showCard={false}
            pins={here ? [
              {
                code: bike.code,
                left: rented ? here.left : wh.left,
                top: rented ? here.top : wh.top,
                kind: debt > 0 ? "debt" : rented ? "rent" : "stock",
                title: bike.code,
                subtitle: bike.gpsUpdatedAt ? `GPS · ${agoText(bike.gpsUpdatedAt, now)}` : "Время GPS неизвестно",
                label: rented && GPS_PROVIDER.demo ? `${bike.code} сейчас` : bike.code,
                caption: bike.gpsUpdatedAt ? `GPS · ${agoText(bike.gpsUpdatedAt, now)}` : "Время GPS неизвестно",
              },
            ] : []}
            route={rented && points.length > 1 ? { points, start: points[0] } : undefined}
            warehouse={
              rented && first
                ? { left: startPct.left, top: startPct.top, label: `${startAtWarehouse ? "Склад" : "Старт"} · ${fmtTime(first.recordedAt)}`, below: true }
                : { left: wh.left, top: wh.top, label: "Склад Велибери", below: true }
            }
          />}
        </section>

        <section aria-label="Данные" style={{ flex: "2 1 320px", minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="card pad facts">
            {facts.map((f) => (
              <div className="f" key={f.label}><span>{f.label}</span><b>{f.value}</b></div>
            ))}
          </div>
          {!GPS_PROVIDER.demo && <StarlineBikeFacts bike={bike} now={now} />}
          <div className="card pad" style={{ display: "flex", flexDirection: "column" }}>
            <h2 className="h2" style={{ marginBottom: 10 }}>История</h2>
            {bike.events.map((e) => (
              <div className="timeline-row" key={e.id}>
                <i style={{ background: DOT[e.kind] ?? "#6B746C" }} />
                <time dateTime={e.createdAt.toISOString()}>{fmtDayMonth(e.createdAt)}</time>
                <span>{e.text}</span>
              </div>
            ))}
            {!bike.events.length && <div className="empty">Событий пока нет</div>}
          </div>
        </section>
      </div>
    </main>
  );
}
