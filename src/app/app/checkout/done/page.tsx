import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CheckCircle2, LockOpen } from "lucide-react";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { rub } from "@/lib/money";

export const metadata: Metadata = { title: "Оплачено" };

export default async function CheckoutDone({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const me = await requireCourier();
  const { id } = await searchParams;
  const intent = id ? await db.paymentIntent.findUnique({ where: { id } }) : null;
  if (!intent || intent.clientId !== me.id || intent.status !== "SUCCEEDED") notFound();
  const bike = await db.bike.findFirst({ where: { contracts: { some: { clientId: me.id, status: "ACTIVE" } } } });

  return (
    <div className="m-page no-tabs" style={{ display: "flex", flexDirection: "column", justifyContent: "center", padding: 24, gap: 18, textAlign: "center", alignItems: "center" }}>
      <CheckCircle2 size={84} color="var(--green-600)" strokeWidth={1.6} aria-hidden />
      <div>
        <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: -0.5 }}>Оплачено {rub(intent.amount)}</div>
        <div className="m-sub" style={{ fontSize: 15, marginTop: 6 }}>Спасибо! Платёж уже виден в Велибери.</div>
      </div>
      {bike && !bike.locked && (
        <div className="m-note" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <LockOpen size={18} aria-hidden /> {bike.code} доступен — можно ехать
        </div>
      )}
      <Link href="/app" className="m-btn green" style={{ maxWidth: 360 }}>На главную</Link>
    </div>
  );
}
