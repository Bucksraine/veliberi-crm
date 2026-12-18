import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/dates";
import { rub } from "@/lib/money";
import { RowLink } from "@/components/RowLink";
import { rentalNumber } from "@/lib/rental-label";
import { documentStatus } from "@/lib/contract-documents";

export const metadata: Metadata = { title: "Договоры" };

export default async function ContractsPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const { f } = await searchParams;
  const filter = f === "closed" ? "CLOSED" : f === "all" ? undefined : "ACTIVE";
  const [contracts, activeCount, closedCount] = await Promise.all([
    db.contract.findMany({
      where: filter ? { status: filter } : undefined,
      include: { client: true, bike: true, tariff: true, rentalImport: true, documents: { select: { kind: true }, distinct: ["kind"] } },
      orderBy: { number: "desc" },
    }),
    db.contract.count({ where: { status: "ACTIVE" } }),
    db.contract.count({ where: { status: "CLOSED" } }),
  ]);
  const tab = (id: string | undefined, label: string) => {
    const current = (f ?? "active") === (id ?? "active");
    return <Link href={id ? `/contracts?f=${id}` : "/contracts"} aria-current={current ? "true" : undefined}>{label}</Link>;
  };

  return (
    <main className="main">
      <div className="page-head">
        <div className="titles">
          <h1 className="h1">Договоры</h1>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <Link href="/contracts/import" className="btn btn-light">Перенести аренду</Link>
          <Link href="/contracts/new" className="btn btn-dark">
            <Plus size={16} strokeWidth={2.6} color="#5CC85A" aria-hidden /> Выдать велосипед
          </Link>
        </div>
      </div>
      <nav className="segmented" aria-label="Фильтр" style={{ alignSelf: "flex-start" }}>
        {tab(undefined, `Действуют · ${activeCount}`)}
        {tab("closed", `Закрыты · ${closedCount}`)}
        {tab("all", `Все · ${activeCount + closedCount}`)}
      </nav>
      <div className="card table-wrap">
        <table className="table" style={{ minWidth: 760 }}>
          <thead>
            <tr><th>Номер</th><th>Клиент</th><th>Велосипед</th><th>Тариф</th><th>Период</th><th>Статус</th><th>Документ</th></tr>
          </thead>
          <tbody>
            {contracts.map((c) => (
              <RowLink key={c.id} href={`/contracts/${c.id}`}>
                <td style={{ fontWeight: 700 }}><Link href={`/contracts/${c.id}`}>{rentalNumber(c)}</Link></td>
                <td style={{ fontWeight: 600 }}><Link href={`/clients/${c.clientId}`}>{c.client.fullName}</Link></td>
                <td><Link href={`/bikes/${c.bike.code}`} className="bike-tag">{c.bike.code}</Link></td>
                <td className="soft">{c.tariff.name} · {rub(c.price)}</td>
                <td className="soft">с {fmtDate(c.startAt)}{c.closedAt ? ` по ${fmtDate(c.closedAt)}` : ""}</td>
                <td><span className={`status ${c.status === "ACTIVE" ? "ok" : "grey"}`}>{c.status === "ACTIVE" ? "Действует" : "Закрыт"}</span></td>
                <td style={{ textAlign: "right" }}>
                  <Link href={`/contracts/${c.id}`} className="link">
                    {c.rentalImport && !c.documents.length ? "Бумажный договор" : documentStatus(c.documents.map((d) => d.kind))}
                  </Link>
                </td>
              </RowLink>
            ))}
          </tbody>
        </table>
        {!contracts.length && <div className="empty">Договоров нет</div>}
      </div>
    </main>
  );
}
