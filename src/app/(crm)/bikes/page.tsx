import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { debtors } from "@/lib/billing";
import { agoText } from "@/lib/dates";
import { rub } from "@/lib/money";
import { GPS_PROVIDER } from "@/lib/gps";
import { RowLink } from "@/components/RowLink";
import { SearchInput } from "@/components/SearchInput";
import { AddBike } from "./AddBike";
import { StarlineManager } from "./StarlineManager";
import { starlineHealth } from "@/lib/starline-sync";
import { gpsLabel } from "@/lib/starline-view";

export const metadata: Metadata = { title: "Велосипеды и GPS" };

type Filter = "all" | "rent" | "stock" | "debt" | "review";

export default async function BikesPage({ searchParams }: { searchParams: Promise<{ f?: string; q?: string }> }) {
  const sp = await searchParams;
  const filter: Filter = (["rent", "stock", "debt", "review"] as const).find((f) => f === sp.f) ?? "all";
  const q = (sp.q ?? "").trim().toLowerCase();
  const now = new Date();
  const [bikes, debts, sync] = await Promise.all([
    db.bike.findMany({ include: { contracts: { where: { status: "ACTIVE" }, include: { client: true } },
      starlineDevice: { select: { connection: true, missingSince: true, lastSeenAt: true } } }, orderBy: { code: "asc" } }),
    debtors(now),
    starlineHealth(),
  ]);
  const debtByContract = new Map(debts.map((d) => [d.contractId, d]));
  const fleet = bikes.map((b) => {
    const active = b.contracts[0];
    return { ...b, client: active?.client, debt: active && debtByContract.get(active.id) };
  });
  const rows = fleet
    .filter((b) => (filter === "rent" ? b.status === "RENTED" : filter === "stock" ? b.status === "STOCK" : filter === "review" ? b.status === "REVIEW" : filter === "debt" ? !!b.debt : true))
    .filter((b) => !q || b.code.toLowerCase().includes(q) || b.client?.fullName.toLowerCase().includes(q));

  const counts = {
    all: bikes.length,
    rent: bikes.filter((b) => b.status === "RENTED").length,
    stock: bikes.filter((b) => b.status === "STOCK").length,
    review: bikes.filter((b) => b.status === "REVIEW").length,
    debt: fleet.filter((b) => !!b.debt).length,
  };
  const tab = (id: Filter, label: string) => (
    <Link href={id === "all" ? "/bikes" : `/bikes?f=${id}`} aria-current={filter === id ? "true" : undefined} scroll={false}>{label} · {counts[id]}</Link>
  );
  const maxN = Math.max(0, ...bikes.map((b) => Number(b.code.replace(/\D/g, "")) || 0));

  return (
    <main className="main">
      <div className="page-head">
        <div className="titles">
          <h1 className="h1">Велосипеды и GPS</h1>
          <span className="sub">{sync.lastSuccess && !GPS_PROVIDER.demo ? "StarLine · мониторинг" : GPS_PROVIDER.name}{GPS_PROVIDER.demo ? " · демо-данные" : ""}</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          {!GPS_PROVIDER.demo && <StarlineManager />}
          <AddBike suggested={`VB-${String(maxN + 1).padStart(3, "0")}`} />
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
        <Suspense><SearchInput placeholder="Номер велосипеда или арендатор" /></Suspense>
        <nav className="segmented" aria-label="Фильтр">
          {tab("all", "Все")}
          {tab("rent", "В аренде")}
          {tab("stock", "На складе")}
          {tab("debt", "С долгом")}
          {counts.review > 0 && tab("review", "Требуют сверки")}
        </nav>
      </div>
      <div className="card table-wrap">
        <table className="table" style={{ minWidth: 760 }}>
          <thead>
            <tr><th>Велосипед</th><th>Статус</th><th>Арендатор</th><th>Заряд</th><th>Пробег сегодня</th><th>GPS</th></tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <RowLink key={b.id} href={`/bikes/${b.code}`}>
                <td><span className="bike-tag">{b.code}</span></td>
                <td>
                  {b.debt ? (
                    <span className="status debt">{b.locked ? "Заблокирован · " : "Долг "}{rub(b.debt.sum)}</span>
                  ) : b.status === "RENTED" ? (
                    <span className="status ok">В аренде</span>
                  ) : b.status === "REVIEW" ? (
                    <span className="status soon">Требует сверки</span>
                  ) : b.status === "SERVICE" ? (
                    <span className="status soon">В ремонте</span>
                  ) : (
                    <span className="status grey">На складе</span>
                  )}
                </td>
                <td style={{ fontWeight: 600 }}>{b.client ? <Link href={`/clients/${b.client.id}`} style={{ color: "inherit" }}>{b.client.fullName}</Link> : <span className="muted">—</span>}</td>
                <td className="soft" style={{ color: GPS_PROVIDER.demo && b.battery < 20 ? "var(--red-700)" : undefined }}>{GPS_PROVIDER.demo ? `${b.battery}%` : "—"}</td>
                <td className="soft">{b.status === "RENTED" && GPS_PROVIDER.demo ? `${Math.round(b.mileageToday)} км` : "—"}</td>
                <td className="soft">{GPS_PROVIDER.demo
                  ? b.status === "RENTED" && b.gpsUpdatedAt ? agoText(b.gpsUpdatedAt, now) : "на складе"
                  : b.starlineDevice ? gpsLabel(b.starlineDevice, sync.status, now) : "—"}</td>
              </RowLink>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="empty">Ничего не нашли</div>}
      </div>
    </main>
  );
}
