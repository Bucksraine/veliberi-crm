import type { Metadata } from "next";
import { ChevronRight, FileText, LogOut } from "lucide-react";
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
      <header className="m-top">
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div className="avatar" style={{ width: 58, height: 58, fontSize: 20, background: "#1e241e", color: "var(--green-400)" }}>{initials(me.fullName)}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{me.fullName}</div>
            <span className="hint">{me.phone}</span>
          </div>
        </div>
      </header>
      <div className="m-body">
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
            <h2 className="m-h2">Документы</h2>
            <section className="m-card flat" aria-label="Документы">
              {contracts.map((c) => (
                <a key={c.id} href={`/api/contracts/${c.id}/docx`} className="m-list-item">
                  <span className="m-ico"><FileText size={20} aria-hidden /></span>
                  <span className="grow">
                    <b>Договор № {c.number}</b>
                    <span>{c.bike.code} · от {fmtDate(c.startAt)}{c.status === "CLOSED" ? " · закрыт" : ""}</span>
                  </span>
                  <ChevronRight size={18} color="var(--muted)" aria-hidden />
                </a>
              ))}
            </section>
          </>
        )}

        <form action={logoutAction}>
          <button className="m-btn light" style={{ color: "var(--red-700)" }}>
            <LogOut size={18} aria-hidden /> Выйти
          </button>
        </form>
      </div>
    </>
  );
}
