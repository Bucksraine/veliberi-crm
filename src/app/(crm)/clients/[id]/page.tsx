import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Download, Plus } from "lucide-react";
import { db } from "@/lib/db";
import { chargeState } from "@/lib/billing";
import { payStatus } from "@/lib/clients";
import { fmtDate, fmtDayMonth } from "@/lib/dates";
import { rub } from "@/lib/money";
import { maskPassport } from "@/lib/format";
import { botLink } from "@/lib/bot/messages";
import { PayButton } from "@/components/PayButton";
import { ClientEdit } from "./ClientEdit";
import { BotLink } from "./BotLink";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const c = await db.client.findUnique({ where: { id: Number((await params).id) || 0 }, select: { fullName: true } });
  return { title: c?.fullName ?? "Клиент" };
}

const STATE_UI = {
  paid: { text: "Оплачено", tone: "ok" },
  overdue: { text: "Просрочено", tone: "debt" },
  today: { text: "Срок сегодня", tone: "soon" },
  soon: { text: "Скоро срок", tone: "soon" },
  upcoming: { text: "Ожидается", tone: "grey" },
} as const;

export default async function ClientPage({ params }: Params) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const client = await db.client.findUnique({
    where: { id },
    include: {
      contracts: {
        orderBy: { startAt: "desc" },
        include: { bike: true, tariff: true, charges: { orderBy: { dueAt: "desc" } } },
      },
    },
  });
  if (!client) notFound();

  const now = new Date();
  const active = client.contracts.find((c) => c.status === "ACTIVE");
  const open = client.contracts.flatMap((c) => c.charges.filter((ch) => !ch.paidAt));
  const status = payStatus(open, !!active, now);
  const charges = client.contracts
    .flatMap((c) => c.charges.map((ch) => ({ ...ch, bike: c.bike.code, number: c.number })))
    .sort((a, b) => +b.dueAt - +a.dueAt)
    .slice(0, 20);

  return (
    <main className="main">
      <div className="page-head">
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <Link href="/clients" className="link">← Клиенты</Link>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h1 className="h1">{client.fullName}</h1>
            <span className={`status lg ${status.tone}`}>{status.text}</span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <ClientEdit client={{ id: client.id, fullName: client.fullName, passport: client.passport, phone: client.phone, telegramUsername: client.telegramUsername ? `@${client.telegramUsername}` : "", note: client.note }} />
          {!active && (
            <Link href={`/contracts/new?client=${client.id}`} className="btn btn-dark">
              <Plus size={16} strokeWidth={2.6} color="#5CC85A" aria-hidden /> Выдать велосипед
            </Link>
          )}
        </div>
      </div>

      <div className="row-wrap" style={{ alignItems: "flex-start" }}>
        <div style={{ flex: "2 1 320px", minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
          <section className="card pad facts" aria-label="Данные клиента">
            <div className="f"><span>Телефон</span><b><a href={`tel:${client.phone.replace(/[^\d+]/g, "")}`} style={{ color: "inherit" }}>{client.phone}</a></b></div>
            <div className="f"><span>Паспорт</span><b title="Полностью — в договоре">{maskPassport(client.passport)}</b></div>
            <div className="f"><span>Велосипед</span><b>{active ? <Link href={`/bikes/${active.bike.code}`}>{active.bike.code}</Link> : "—"}</b></div>
            <div className="f"><span>Тариф</span><b>{active ? `${active.tariff.name} · ${rub(active.price)}` : "—"}</b></div>
            <div className="f"><span>Telegram</span><b>{client.telegramUsername ? <a href={`https://t.me/${client.telegramUsername}`} target="_blank" rel="noreferrer" style={{ color: "inherit" }}>@{client.telegramUsername}</a> : "—"}</b></div>
            <div className="f"><span>Клиент с</span><b>{fmtDate(client.createdAt)}</b></div>
            <div className="f"><span>Договоров</span><b>{client.contracts.length}</b></div>
            {client.note && <div className="f" style={{ gridColumn: "1 / -1" }}><span>Заметка</span><b style={{ fontWeight: 500 }}>{client.note}</b></div>}
          </section>

          <section className="card pad" aria-label="Telegram-бот" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <h2 className="h2">Telegram-бот</h2>
              <span className={`status ${client.telegramChatId ? "ok" : "soon"}`}>
                {client.telegramChatId ? "подключён" : client.telegramUsername ? "ждёт запуска" : "не подключён"}
              </span>
            </div>
            <span className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
              {client.telegramChatId
                ? `Подключён ${client.botLinkedAt ? fmtDate(client.botLinkedAt) : ""}. Бот напоминает об оплате автоматически.`
                : client.telegramUsername
                  ? `Telegram @${client.telegramUsername} записан. Как только курьер нажмёт «Запустить» у бота (по QR или сам найдёт его), бот привяжется автоматически. Первым написать курьеру Telegram не даёт.`
                  : "Курьер подключается по QR-коду в договоре или по ссылке — её можно отправить в любой мессенджер. Укажите его @username, чтобы бот узнал его и без QR."}
            </span>
            <BotLink clientId={client.id} link={botLink(client.botLinkCode)} linked={!!client.telegramChatId} />
          </section>
        </div>

        <div style={{ flex: "3 1 460px", minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
          <section className="card table-wrap" aria-label="Договоры">
            <h2 className="h2" style={{ padding: "22px 20px 6px" }}>Договоры</h2>
            <table className="table">
              <tbody>
                {client.contracts.map((c) => (
                  <tr key={c.id}>
                    <td style={{ fontWeight: 600 }}>№ {c.number}</td>
                    <td><Link href={`/bikes/${c.bike.code}`} className="bike-tag">{c.bike.code}</Link></td>
                    <td className="soft">{c.tariff.name} · {rub(c.price)}</td>
                    <td className="soft">{fmtDayMonth(c.startAt)}{c.closedAt ? ` — ${fmtDayMonth(c.closedAt)}` : ""}</td>
                    <td><span className={`status ${c.status === "ACTIVE" ? "ok" : "grey"}`}>{c.status === "ACTIVE" ? "Действует" : "Закрыт"}</span></td>
                    <td style={{ textAlign: "right" }}>
                      <a href={`/api/contracts/${c.id}/docx`} className="link" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                        <Download size={14} aria-hidden /> DOCX
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="card table-wrap" aria-label="Начисления и оплаты">
            <h2 className="h2" style={{ padding: "22px 20px 6px" }}>Начисления и оплаты</h2>
            <table className="table">
              <thead>
                <tr><th>Срок</th><th>Велосипед</th><th>Сумма</th><th>Статус</th><th><span className="sr-only">Действие</span></th></tr>
              </thead>
              <tbody>
                {charges.map((ch) => {
                  const st = STATE_UI[chargeState(ch, now)];
                  const left = ch.amount - ch.paid;
                  return (
                    <tr key={ch.id}>
                      <td className="soft">{fmtDayMonth(ch.dueAt)}</td>
                      <td className="soft">{ch.bike}</td>
                      <td className="num">{rub(ch.amount)}{ch.paid > 0 && left > 0 ? <span className="muted small" style={{ fontWeight: 500 }}> · внесено {rub(ch.paid)}</span> : null}</td>
                      <td><span className={`status ${st.tone}`}>{st.text}</span></td>
                      <td style={{ textAlign: "right", padding: "8px 20px" }}>
                        {left > 0 && <PayButton chargeId={ch.id} left={left} who={client.fullName} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!charges.length && <div className="empty">Начислений пока нет</div>}
          </section>
        </div>
      </div>
    </main>
  );
}
