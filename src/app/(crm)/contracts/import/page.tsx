import Link from "next/link";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import { mskDateInput } from "@/lib/dates";
import { RentalImportForm } from "./RentalImportForm";

export const metadata: Metadata = { title: "Перенос аренды" };

export default async function ImportRentalPage({ searchParams }: { searchParams: Promise<{ bike?: string }> }) {
  const { bike: code } = await searchParams;
  const [bikes, tariffs] = await Promise.all([
    db.bike.findMany({
      where: { status: { in: ["STOCK", "REVIEW"] }, contracts: { none: { status: "ACTIVE" } } },
      select: { id: true, code: true }, orderBy: { code: "asc" },
    }),
    db.tariff.findMany({
      where: { active: true },
      select: { id: true, code: true, name: true, price: true, periodDays: true }, orderBy: { sortOrder: "asc" },
    }),
  ]);
  return (
    <main className="main">
      <div className="titles" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <Link href="/contracts" className="link" style={{ alignSelf: "flex-start" }}>← Договоры</Link>
        <h1 className="h1">Перенос аренды</h1>
        <span className="sub">Внесите данные действующей аренды по бумажному договору.</span>
      </div>
      <RentalImportForm bikes={bikes} tariffs={tariffs} today={mskDateInput(new Date())} bikeId={bikes.find((bike) => bike.code === code)?.id} />
    </main>
  );
}
