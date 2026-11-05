import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { requireCourier } from "@/lib/courier";
import { clientCards } from "@/lib/payments";
import { CardsList } from "./CardsList";

export const metadata: Metadata = { title: "Мои карты" };

export default async function CardsPage({ searchParams }: { searchParams: Promise<{ card?: string }> }) {
  const me = await requireCourier();
  const { card } = await searchParams;
  const cards = await clientCards(me.id);
  return (
    <>
      <header className="m-head">
        <div className="m-head-row">
          <Link href="/app/pay" className="m-back" aria-label="Назад"><ArrowLeft size={20} aria-hidden /></Link>
        </div>
        <h1>Мои карты</h1>
        <span className="over">Основная карта используется для автоплатежа</span>
      </header>
      <div className="m-body">
        {card === "added" && <div className="m-note">Карта добавлена</div>}
        <CardsList cards={cards.map(({ id, brand, last4, expMonth, expYear, isDefault }) => ({ id, brand, last4, expMonth, expYear, isDefault }))} />
      </div>
    </>
  );
}
