import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, CreditCard, FileText, LifeBuoy, LogOut } from "lucide-react";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { fmtDate } from "@/lib/dates";
import { initials } from "@/lib/format";
import { logoutAction } from "../../actions";
import { ProfileForm } from "./ProfileForm";

export const metadata: Metadata = { title: "Профиль" };

export default async function ProfilePage() {
  const me = await requireCourier();
  const contracts = await db.contract.findMany({ where: { clientId: me.id }, include: { bike: true }, orderBy: { startAt: "desc" } });

  return (
    <>
      <header className="m-head">
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div className="avatar" style={{ width: 58, height: 58, fontSize: 20, background: "var(--a-raised)", color: "var(--a-green)" }}>{initials(me.fullName)}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{me.fullName}</div>
            <span className="over">{me.phone}</span>
          </div>
        </div>
      </header>
      <div className="m-body">
        <div className="m-card tight">
          <Link href="/app/cards" className="m-item">
            <span className="m-ico green"><CreditCard size={20} aria-hidden /></span>
            <span className="grow"><b>Мои карты</b><span>Оплата и автоплатёж</span></span>
            <ChevronRight size={18} color="var(--a-text-3)" aria-hidden />
          </Link>
          <Link href="/app/help" className="m-item">
            <span className="m-ico"><LifeBuoy size={20} aria-hidden /></span>
            <span className="grow"><b>Помощь</b><span>Горячая линия, точки, вопросы</span></span>
            <ChevronRight size={18} color="var(--a-text-3)" aria-hidden />
          </Link>
        </div>
        <ProfileForm
          initial={{
            fullName: me.fullName,
            telegramUsername: me.telegramUsername ? `@${me.telegramUsername}` : "",
            whatsapp: me.whatsapp ?? "",
            max: me.max ?? "",
            vk: me.vk ?? "",
            instagram: me.instagram ?? "",
            inn: me.inn ?? "",
            bankName: me.bankName ?? "",
            bankBik: me.bankBik ?? "",
            bankAccount: me.bankAccount ?? "",
          }}
        />

        {contracts.length > 0 && (
          <>
            <h2 className="m-section-title">Документы</h2>
            <section className="m-card tight" aria-label="Документы">
              {contracts.map((c) => (
                <a key={c.id} href={`/api/contracts/${c.id}/docx`} className="m-item">
                  <span className="m-ico"><FileText size={20} aria-hidden /></span>
                  <span className="grow">
                    <b>Договор № {c.number}</b>
                    <span>{c.bike.code} · от {fmtDate(c.startAt)}{c.status === "CLOSED" ? " · закрыт" : ""}</span>
                  </span>
                  <ChevronRight size={18} color="var(--a-text-3)" aria-hidden />
                </a>
              ))}
            </section>
          </>
        )}

        <form action={logoutAction}>
          <button className="m-btn dark" style={{ color: "var(--a-red)" }}>
            <LogOut size={18} aria-hidden /> Выйти
          </button>
        </form>
      </div>
    </>
  );
}
