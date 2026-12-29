import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { db } from "@/lib/db";
import { agoText, daysText, fmtWeekdayLong, startOfDay } from "@/lib/dates";
import { rub } from "@/lib/money";
import { initials, shortName, signed } from "@/lib/format";
import { projectPct, WAREHOUSE } from "@/lib/geo";
import { overviewKpis } from "@/lib/stats";
import { notices } from "@/lib/notices";
import { GPS_PROVIDER } from "@/lib/gps";
import { getBotSettings } from "@/lib/bot/reminders";
import { ParkMap, type MapPin } from "@/components/ParkMap";
import { LiveFleetMap } from "@/components/LiveFleetMap";
import { requireSession } from "@/lib/auth";
import { crmArchivePath, crmTilePath, fleetMapData } from "@/lib/fleet-map-data";
import { GlobalSearch } from "@/components/GlobalSearch";
import { Notifications } from "@/components/Notifications";

export const metadata: Metadata = { title: "Обзор" };

function Kpi({ label, value, delta, tone }: { label: string; value: string; delta?: string; tone: "good" | "bad" | "neutral" }) {
  return (
    <div className="kpi">
      <div className="top">
        <span className="label">{label}</span>
        {delta && <span className={`delta ${tone}`} title="Изменение за 7 дней">{delta}</span>}
      </div>
      <span className="value">{value}</span>
    </div>
  );
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ bike?: string }> }) {
  await requireSession();
  const { bike: selectedBike } = await searchParams;
  const now = new Date();
  const [k, bikes, settings, fleet] = await Promise.all([
    overviewKpis(now),
    GPS_PROVIDER.demo ? db.bike.findMany({
      where: { status: "RENTED" },
      include: { contracts: { where: { status: "ACTIVE" }, include: { client: true } } },
      orderBy: { code: "asc" },
    }) : [],
    getBotSettings(),
    GPS_PROVIDER.demo ? null : fleetMapData(now),
  ]);
  const notes = await notices(k.debts, now);
  const debtByBike = new Map(k.debts.map((d) => [d.bikeCode, d]));

  const pins: MapPin[] = bikes.flatMap((b) => {
    if (!GPS_PROVIDER.demo || b.lat === null || b.lng === null || !b.gpsUpdatedAt) return [];
    const client = b.contracts[0]?.client;
    const debt = debtByBike.get(b.code);
    const pos = projectPct(b.lat, b.lng);
    return [{
      code: b.code,
      left: pos.left,
      top: pos.top,
      kind: debt ? "debt" : "rent",
      title: `${b.code} · ${client ? shortName(client.fullName) : "—"}`,
      subtitle: debt
        ? `Долг ${rub(debt.sum)} · ${debt.balance.penalties === debt.sum ? "штрафы" : debt.hasUndatedOpeningDebt ? "включает начальный долг" : daysText(debt.days)}${GPS_PROVIDER.demo ? ` · GPS обновлён ${agoText(b.gpsUpdatedAt, now)}` : ""}`
        : GPS_PROVIDER.demo ? `В аренде · заряд ${b.battery}% · GPS обновлён ${agoText(b.gpsUpdatedAt, now)}` : "В аренде · GPS не подключён",
    }];
  });
  const wh = projectPct(WAREHOUSE.lat, WAREHOUSE.lng);

  // Сегодняшние напоминания по просрочке — чтобы показать «бот напомнил».
  const remindedToday = new Set(
    (
      await db.botMessage.findMany({
        where: {
          chargeId: { in: k.debts.map((d) => d.oldestChargeId) }, kind: { in: ["overdue", "manual_overdue"] },
          status: "SENT", deliveredAt: { gte: startOfDay(now) },
        },
        select: { chargeId: true },
      })
    ).map((m) => m.chargeId),
  );

  const payDeltaTone = k.payments.delta >= 0 ? "good" : "bad";
  return (
    <main className="main tight-top">
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
        <GlobalSearch />
        <Notifications items={notes} />
        <Link href="/contracts/new" className="btn btn-dark">
          <Plus size={16} strokeWidth={2.6} color="#5CC85A" aria-hidden />
          Выдать велосипед
        </Link>
      </div>

      <div className="page-head" style={{ gap: 12 }}>
        <div className="titles">
          <span className="eyebrow">{fmtWeekdayLong(now)}</span>
          <h1 className="h1">Парк сегодня</h1>
        </div>
        <span className="pill-live">
          {fleet ? "GPS StarLine" : GPS_PROVIDER.name + " подключён · демо-данные"}
        </span>
      </div>

      <div className="kpis">
        <Kpi label="В аренде" value={String(k.rented.value)} delta={signed(k.rented.delta)} tone={k.rented.delta >= 0 ? "good" : "bad"} />
        <Kpi label="На складе" value={String(k.stock.value)} tone="neutral" />
        <Kpi label="Должники" value={String(k.debtors.value)} delta={signed(k.debtors.delta)} tone={k.debtors.delta <= 0 ? "good" : "bad"} />
        <Kpi label="Оплаты за неделю" value={rub(k.payments.value)} delta={signed(k.payments.delta, "%")} tone={payDeltaTone} />
      </div>

      <div className="row-wrap">
        <section aria-label="Карта парка" className="card map-card" style={{ flex: "3 1 520px", minWidth: 0 }}>
          {fleet ? <LiveFleetMap bikes={fleet.bikes} initialSelected={typeof selectedBike === "string" ? selectedBike : undefined} archive={crmArchivePath()} tiles={crmTilePath()} sync={fleet.sync} now={+now} />
            : <ParkMap
            pins={pins}
            warehouse={{ left: wh.left, top: wh.top, label: `Склад Велибери · ${k.stock.value}` }}
            initialSelected={k.debts[0]?.bikeCode}
            alt="Карта района Коньково с велосипедами парка"
          />}
          <div className="legend">
            <span><i style={{ background: "#2FA24A" }} />В аренде</span>
            <span><i style={{ background: "#6B746C" }} />{fleet ? "Вне аренды" : "На складе"}</span>
            <span><i style={{ background: "#C4321F" }} />Долг по оплате</span>
          </div>
        </section>

        <section aria-label="Требуют внимания" className="card pad" style={{ flex: "2 1 320px", minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <h2 className="h2">Требуют внимания</h2>
            <Link href="/payments" className="link">Все оплаты →</Link>
          </div>
          {!k.debts.length && <div className="empty">Долгов нет — все оплатили вовремя 🎉</div>}
          {k.debts.slice(0, 6).map((d) => (
            <Link key={d.contractId} href={`/contracts/${d.contractId}`} className="list-row">
              <div className="avatar">{initials(d.clientName)}</div>
              <div className="grow">
                <b>{d.clientName}</b>
                <span>{d.bikeCode} · {d.hasUndatedOpeningDebt ? "включает начальный долг" : `просрочено ${daysText(d.days)}`}</span>
              </div>
              <div className="end">
                <span className="sum-red">{rub(d.sum)}</span>
                {process.env.CRM_REDUCED_RELEASE !== "1" && (!d.linked ? (
                  <span className="tiny-amber">бот не подключён</span>
                ) : remindedToday.has(d.oldestChargeId) ? (
                  <span className="tiny-green">бот напомнил</span>
                ) : (
                  <span className="tiny-green">напомнит в {settings.sendHour}:00</span>
                ))}
              </div>
            </Link>
          ))}
          {k.debts.length > 6 && (
            <Link href="/payments" className="link" style={{ paddingTop: 10 }}>Ещё {k.debts.length - 6} →</Link>
          )}
        </section>
      </div>
    </main>
  );
}
