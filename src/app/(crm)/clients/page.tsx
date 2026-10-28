import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Plus } from "lucide-react";
import { clientRows } from "@/lib/clients";
import { initials, maskPhone } from "@/lib/format";
import { plural } from "@/lib/dates";
import { SearchInput } from "@/components/SearchInput";
import { RowLink } from "@/components/RowLink";
import { GPS_PROVIDER } from "@/lib/gps";

export const metadata: Metadata = { title: "Клиенты" };

type Filter = "all" | "ok" | "debt";

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ f?: string; q?: string }> }) {
  const sp = await searchParams;
  const filter: Filter = sp.f === "ok" || sp.f === "debt" ? sp.f : "all";
  const q = (sp.q ?? "").trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");

  const all = await clientRows();
  const debtCount = all.filter((r) => r.status.tone === "debt").length;
  const matches = all.filter(
    (r) =>
      !q ||
      r.name.toLowerCase().includes(q) ||
      (qDigits.length >= 3 && r.phone.replace(/\D/g, "").includes(qDigits)) ||
      (r.bike ?? "").toLowerCase().includes(q) ||
      (!!r.tgUsername && r.tgUsername.includes(q.replace(/^@/, ""))),
  );
  // Должники — наверху: с ними работают в первую очередь.
  const rows = matches
    .filter((r) => filter === "all" || (filter === "debt" ? r.status.tone === "debt" : r.status.tone !== "debt"))
    .sort((a, b) => Number(b.status.tone === "debt") - Number(a.status.tone === "debt") || b.status.debt - a.status.debt || Number(b.active) - Number(a.active));

  const tab = (id: Filter, label: string) => {
    const p = new URLSearchParams();
    if (id !== "all") p.set("f", id);
    if (sp.q) p.set("q", sp.q);
    return (
      <Link href={`/clients${p.size ? `?${p}` : ""}`} aria-current={filter === id ? "true" : undefined} scroll={false}>
        {label}
      </Link>
    );
  };

  return (
    <main className="main">
      <div className="page-head">
        <div className="titles">
          <h1 className="h1">Клиенты</h1>
          <span className="sub">
            {all.length} {plural(all.length, "курьер", "курьера", "курьеров")} · у {debtCount} есть долг
            {GPS_PROVIDER.demo ? " · демо-данные" : ""}
          </span>
        </div>
        <Link href="/contracts/new" className="btn btn-dark">
          <Plus size={16} strokeWidth={2.6} color="#5CC85A" aria-hidden />
          Новый клиент
        </Link>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
        <Suspense>
          <SearchInput placeholder="Имя, телефон или номер велосипеда" />
        </Suspense>
        <nav className="segmented" aria-label="Фильтр">
          {tab("all", `Все · ${all.length}`)}
          {tab("ok", `Без долга · ${all.length - debtCount}`)}
          {tab("debt", `С долгом · ${debtCount}`)}
        </nav>
      </div>

      <div className="card table-wrap">
        <table className="table" style={{ minWidth: 820 }}>
          <thead>
            <tr>
              <th>Клиент</th>
              <th>Велосипед</th>
              <th>Тариф</th>
              <th>Договор</th>
              <th>Бот</th>
              <th>Оплата</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <RowLink key={r.id} href={`/clients/${r.id}`}>
                <td>
                  <div className="person">
                    <span className="avatar sm">{initials(r.name)}</span>
                    <span className="lines">
                      <b>{r.name}</b>
                      <span>{maskPhone(r.phone)}</span>
                    </span>
                  </div>
                </td>
                <td>{r.bike ? <Link href={`/bikes/${r.bike}`} className="bike-tag">{r.bike}</Link> : <span className="muted">—</span>}</td>
                <td className="soft">{r.plan}</td>
                <td className="soft">{r.contract}</td>
                <td>
                  <span className="small" style={{ fontWeight: 600, color: r.linked ? "var(--green-700)" : "var(--amber)" }} title={r.tgUsername ? `@${r.tgUsername}` : undefined}>
                    {r.linked ? "подключён" : r.tgUsername ? "ждёт запуска" : "не подключён"}
                  </span>
                </td>
                <td>
                  <span className={`status ${r.status.tone}`}>{r.status.text}</span>
                </td>
              </RowLink>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="empty">Никого не нашли{q ? ` по запросу «${sp.q}»` : ""}</div>}
      </div>
    </main>
  );
}
