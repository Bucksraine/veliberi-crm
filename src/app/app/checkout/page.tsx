import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { Landmark } from "lucide-react";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { rub } from "@/lib/money";
import { BankConfirm } from "./BankConfirm";

export const metadata: Metadata = { title: "Оплата" };

/**
 * Страница банка. В демо — тестовый банк (деньги не списываются).
 * С боевым провайдером сюда не попадают: курьер уходит на страницу банка по ссылке провайдера.
 */
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const me = await requireCourier();
  const { id } = await searchParams;
  const intent = id ? await db.paymentIntent.findUnique({ where: { id } }) : null;
  if (!intent || intent.clientId !== me.id) notFound();
  if (intent.status === "SUCCEEDED") redirect(`/app/checkout/done?id=${intent.id}`);
  if (intent.status !== "PENDING") redirect("/app/pay");

  return (
    <div className="m-bank">
      <div className="m-bank-head">
        <Landmark size={22} aria-hidden />
        <b style={{ fontSize: 17 }}>Тестовый банк</b>
      </div>
      <div className="m-bank-test">Тестовый режим — деньги не списываются</div>
      <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
        <div className="m-card" style={{ alignItems: "center", textAlign: "center" }}>
          <span className="m-sub">Велибери · аренда электровелосипеда</span>
          <div className="m-big">{rub(intent.amount)}</div>
          <span className="m-sub">{intent.method === "sbp" ? "Оплата по СБП" : "Оплата картой"}</span>
        </div>
        <BankConfirm id={intent.id} method={intent.method} saveCard={intent.saveCard} />
      </div>
    </div>
  );
}
