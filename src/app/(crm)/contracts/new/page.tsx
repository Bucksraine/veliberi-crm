import type { Metadata } from "next";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/dates";
import { companySettings } from "@/lib/settings";
import { GPS_PROVIDER } from "@/lib/gps";
import { IssueForm } from "./IssueForm";

export const metadata: Metadata = { title: "Выдача велосипеда" };

export default async function NewContractPage({ searchParams }: { searchParams: Promise<{ client?: string; bike?: string }> }) {
  const sp = await searchParams;
  const [bikes, tariffs, clients, last, company] = await Promise.all([
    db.bike.findMany({ where: { status: "STOCK" }, orderBy: { code: "asc" }, select: { id: true, code: true } }),
    db.tariff.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    // Для «Взять из базы» — клиенты без действующего договора идут первыми.
    db.client.findMany({
      select: { id: true, fullName: true, passport: true, phone: true, telegramUsername: true, contracts: { where: { status: "ACTIVE" }, select: { id: true } } },
      orderBy: { fullName: "asc" },
    }),
    db.contract.findFirst({ orderBy: { number: "desc" }, select: { number: true } }),
    companySettings(),
  ]);
  const preClient = clients.find((c) => c.id === Number(sp.client));
  const preBike = bikes.find((b) => b.code === sp.bike);

  return (
    <main className="main">
      <div className="titles" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <h1 className="h1">Выдача велосипеда</h1>
        <span className="sub">Заполняете форму — договор аренды собирается сам, справа видно результат</span>
      </div>
      <IssueForm
        bikes={bikes}
        tariffs={tariffs.map((t) => ({ id: t.id, code: t.code, name: t.name, price: t.price }))}
        clients={clients.map((c) => ({ id: c.id, fullName: c.fullName, passport: c.passport, phone: c.phone, telegramUsername: c.telegramUsername, active: c.contracts.length > 0 }))}
        nextNumber={(last?.number ?? 0) + 1}
        today={fmtDate(new Date())}
        company={company}
        gpsDemo={GPS_PROVIDER.demo}
        initialClientId={preClient?.id}
        initialBikeId={preBike?.id}
      />
    </main>
  );
}
