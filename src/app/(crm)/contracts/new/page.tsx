import type { Metadata } from "next";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/dates";
import { companySettings } from "@/lib/settings";
import { GPS_PROVIDER } from "@/lib/gps";
import { IssueForm } from "./IssueForm";
import { nextContractNumber } from "@/lib/contract-sequence";

export const metadata: Metadata = { title: "Выдача велосипеда" };

export default async function NewContractPage({ searchParams }: { searchParams: Promise<{ client?: string; bike?: string }> }) {
  const sp = await searchParams;
  const [bikes, tariffs, clients, nextNumber, company] = await Promise.all([
    db.bike.findMany({ where: { status: "STOCK" }, orderBy: { code: "asc" }, select: { id: true, code: true, model: true } }),
    db.tariff.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    // Для «Взять из базы» — клиенты без действующего договора идут первыми.
    db.client.findMany({
      select: { id: true, fullName: true, passport: true, phone: true, registrationAddress: true, telegramUsername: true, contracts: { where: { status: "ACTIVE" }, select: { id: true } } },
      orderBy: { fullName: "asc" },
    }),
    nextContractNumber(db),
    companySettings(),
  ]);
  const preClient = clients.find((c) => c.id === Number(sp.client));
  const preBike = bikes.find((b) => b.code === sp.bike);

  return (
    <main className="main">
      <div className="titles" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <h1 className="h1">Выдача велосипеда</h1>
        <span className="sub">Сверьте данные перед выдачей. Предпросмотр DOCX доступен в карточке договора.</span>
      </div>
      <IssueForm
        bikes={bikes}
        tariffs={tariffs.map((t) => ({ id: t.id, code: t.code, name: t.name, price: t.price, periodDays: t.periodDays }))}
        clients={clients.map((c) => ({ id: c.id, fullName: c.fullName, passport: c.passport, phone: c.phone, registrationAddress: c.registrationAddress, telegramUsername: c.telegramUsername, active: c.contracts.length > 0 }))}
        nextNumber={nextNumber}
        today={fmtDate(new Date())}
        company={company}
        gpsDemo={GPS_PROVIDER.demo}
        initialClientId={preClient?.id}
        initialBikeId={preBike?.id}
      />
    </main>
  );
}
