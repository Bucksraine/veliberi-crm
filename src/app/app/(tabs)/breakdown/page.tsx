import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft, Phone, Wrench } from "lucide-react";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { companySettings } from "@/lib/settings";
import { BREAKDOWN_KINDS } from "@/lib/rider";
import { fmtTime } from "@/lib/dates";
import { BreakdownForm } from "./BreakdownForm";

export const metadata: Metadata = { title: "Поломка" };

export default async function BreakdownPage() {
  const me = await requireCourier();
  const [rental, ticket, company] = await Promise.all([
    db.contract.findFirst({ where: { clientId: me.id, status: "ACTIVE" }, include: { bike: true } }),
    db.serviceTicket.findFirst({ where: { clientId: me.id, status: { in: ["NEW", "IN_PROGRESS"] } }, orderBy: { createdAt: "desc" } }),
    companySettings(),
  ]);
  if (!rental) redirect("/app");

  return (
    <>
      <header className="m-head">
        <div className="m-head-row">
          <Link href="/app" className="m-back" aria-label="Назад"><ArrowLeft size={20} aria-hidden /></Link>
          <span className="m-plate">{rental.bike.code}</span>
        </div>
        <h1>{ticket ? "Заявка на ремонт" : "Что случилось?"}</h1>
        <span className="over">{ticket ? "Механик уже в курсе" : "Опишите проблему — механик свяжется в течение 15 минут"}</span>
      </header>
      <div className="m-body">
        {ticket ? (
          <div className="m-card">
            <div className="m-row" style={{ justifyContent: "flex-start", gap: 14 }}>
              <span className="m-ico amber"><Wrench size={22} aria-hidden /></span>
              <span>
                <b style={{ display: "block", fontSize: 17 }}>{BREAKDOWN_KINDS[ticket.kind]}</b>
                <span className="m-sub">Принята в {fmtTime(ticket.createdAt)} · {ticket.status === "IN_PROGRESS" ? "механик едет" : "ждёт механика"}</span>
              </span>
            </div>
            {ticket.comment && <span className="m-sub">«{ticket.comment}»</span>}
            <span className="m-sub">Если байк не едет — оставьте его в безопасном месте и поставьте на охрану. Если можете — приезжайте на ближайшую точку, заменим на месте.</span>
          </div>
        ) : (
          <BreakdownForm kinds={Object.entries(BREAKDOWN_KINDS)} />
        )}
        {company.hotline && (
          <a className="m-btn dark" href={`tel:${company.hotline.replace(/[^\d+]/g, "")}`}>
            <Phone size={18} aria-hidden /> Позвонить на горячую линию
          </a>
        )}
      </div>
    </>
  );
}
