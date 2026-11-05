import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { Landmark } from "lucide-react";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { DEMO_CARDS } from "@/lib/payments";
import { rub } from "@/lib/money";
import { BankConfirm } from "./BankConfirm";

export const metadata: Metadata = { title: "Банк" };

/**
 * Страница банка. В демо — тестовый банк (деньги не списываются, номер карты не вводится).
 * С боевым провайдером сюда не попадают: курьер уходит на страницу банка по ссылке провайдера.
 */
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const me = await requireCourier();
  const { id } = await searchParams;
  const intent = id ? await db.paymentIntent.findUnique({ where: { id } }) : null;
  if (!intent || intent.clientId !== me.id) notFound();
  if (intent.status === "SUCCEEDED") redirect(intent.method === "bind" ? intent.returnTo : `/app/checkout/done?id=${intent.id}`);
  if (intent.status !== "PENDING") redirect(intent.returnTo);
  const bind = intent.method === "bind";

  return (
    <div className="m-bank">
      <div className="m-bank-head">
        <Landmark size={22} aria-hidden />
        <b style={{ fontSize: 17 }}>Тестовый банк</b>
      </div>
      <div className="m-bank-test">Тестовый режим — деньги не списываются</div>
      <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="m-card" style={{ alignItems: "center", textAlign: "center", gap: 6 }}>
          <span className="m-sub">Велибери · {bind ? "привязка карты" : "аренда электробайка"}</span>
          <div className="m-big" style={{ fontSize: 34 }}>{bind ? "Новая карта" : rub(intent.amount)}</div>
          <span className="m-sub">{bind ? "Проверочное списание 0 ₽" : "Оплата по СБП"}</span>
        </div>
        <BankConfirm id={intent.id} bind={bind} cards={DEMO_CARDS.map((c) => ({ brand: c.brand, last4: c.last4 }))} />
      </div>
    </div>
  );
}
