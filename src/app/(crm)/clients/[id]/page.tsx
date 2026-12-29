import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { db } from "@/lib/db";
import { chargeState } from "@/lib/billing";
import { payStatus } from "@/lib/clients";
import { fmtDate, fmtDayMonth, fmtTime } from "@/lib/dates";
import { rub } from "@/lib/money";
import { maskPassport } from "@/lib/format";
import { PayButton } from "@/components/PayButton";
import { ClientEdit } from "./ClientEdit";
import { BotLink } from "./BotLink";
import { rentalNumber } from "@/lib/rental-label";
import { balanceOf, isDebt } from "@/lib/balance";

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
const METHODS: Record<string, string> = { cash: "Наличные", card: "Карта", transfer: "Перевод", sbp: "СБП", autopay: "Автоплатёж" };

export default async function ClientPage({ params }: Params) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const client = await db.client.findUnique({
    where: { id },
    include: {
      contracts: {
        orderBy: { startAt: "desc" },
        include: {
          bike: true, tariff: true, rentalImport: true, charges: { orderBy: { dueAt: "desc" } },
          paymentOperations: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20 },
        },
      },
    },
  });
  if (!client) notFound();

  const now = new Date();
  const [telegramLink, telegramEvents] = await Promise.all([
    db.telegramLink.findFirst({
      where: { clientId: client.id, approvedAt: null, revokedAt: null, expiresAt: { gt: now } },
      select: { expiresAt: true, claimedAt: true }, orderBy: { id: "desc" },
    }),
    db.telegramLinkEvent.findMany({
      where: { clientId: client.id }, select: { kind: true, createdAt: true }, orderBy: { id: "desc" }, take: 5,
    }),
  ]);
  const telegramStatus = client.telegramVerifiedAt
    ? client.telegramBlockedAt ? "доставка заблокирована" : "подключён"
    : telegramLink?.claimedAt ? "ожидает подтверждения" : telegramLink ? "ссылка выдана"
      : client.telegramChatId ? "требуется подтверждение" : "не подключён";
  const active = client.contracts.find((c) => c.status === "ACTIVE");
  const open = client.contracts.flatMap((c) => c.charges.filter((ch) => !ch.paidAt));
  const status = payStatus(open, !!active, now);
  const balance = balanceOf(open.filter((charge) => isDebt(charge, now)));
  const charges = client.contracts
    .flatMap((c) => c.charges.map((ch) => ({ ...ch, bike: c.bike.code })))
    .sort((a, b) => {
      const priority = (ch: typeof a) => ch.kind === "OPENING_BALANCE" && ch.paid < ch.amount ? 1 : 0;
      return priority(b) - priority(a) || +b.dueAt - +a.dueAt;
    })
    .slice(0, 20);
  const receipts = client.contracts.flatMap((contract) => contract.paymentOperations)
    .sort((a, b) => +b.createdAt - +a.createdAt || b.id - a.id).slice(0, 20);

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
            <div className="f"><span>Паспорт</span><b>{maskPassport(client.passport)}</b></div>
            <div className="f"><span>Велосипед</span><b>{active ? <Link href={`/bikes/${active.bike.code}`}>{active.bike.code}</Link> : "—"}</b></div>
            <div className="f"><span>Тариф</span><b>{active ? `${active.tariff.name} · ${rub(active.price)}` : "—"}</b></div>
            <div className="f"><span>Telegram</span><b>{client.telegramUsername ? <a href={`https://t.me/${client.telegramUsername}`} target="_blank" rel="noreferrer" style={{ color: "inherit" }}>@{client.telegramUsername}</a> : "—"}</b></div>
            <div className="f"><span>Клиент с</span><b>{fmtDate(client.createdAt)}</b></div>
            <div className="f"><span>Договоров</span><b>{client.contracts.length}</b></div>
            {client.note && <div className="f" style={{ gridColumn: "1 / -1" }}><span>Заметка</span><b style={{ fontWeight: 500 }}>{client.note}</b></div>}
          </section>

          {process.env.CRM_REDUCED_RELEASE !== "1" && <section className="card pad" aria-label="Telegram-бот" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <h2 className="h2">Telegram-бот</h2>
              <span className={`status ${telegramStatus === "подключён" ? "ok" : "soon"}`}>
                {telegramStatus}
              </span>
            </div>
            <BotLink clientId={client.id} hasAccount={!!client.telegramChatId} verified={!!client.telegramVerifiedAt}
              activeLink={!!telegramLink} awaitingApproval={!!telegramLink?.claimedAt} />
            {telegramEvents.length > 0 && <details className="small">
              <summary>История подключения</summary>
              <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                {telegramEvents.map((event, index) => <li key={index}>
                  {fmtDayMonth(event.createdAt)} · {fmtTime(event.createdAt)} · {({
                    ISSUED: "Ссылка создана", CLAIMED: "Получена заявка", REVOKED: "Ссылка отозвана",
                    LINKED: "Аккаунт подтверждён", UNLINKED: "Аккаунт отключён",
                  } as Record<string, string>)[event.kind] ?? event.kind}
                </li>)}
              </ul>
            </details>}
          </section>}
        </div>

        <div style={{ flex: "3 1 460px", minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
          <section className="card table-wrap" aria-label="Договоры">
            <h2 className="h2" style={{ padding: "22px 20px 6px" }}>Договоры</h2>
            <table className="table">
              <tbody>
                {client.contracts.map((c) => (
                  <tr key={c.id}>
                    <td style={{ fontWeight: 600 }}><Link href={`/contracts/${c.id}`}>{rentalNumber(c)}</Link></td>
                    <td><Link href={`/bikes/${c.bike.code}`} className="bike-tag">{c.bike.code}</Link></td>
                    <td className="soft">{c.tariff.name} · {rub(c.price)}</td>
                    <td className="soft">{fmtDayMonth(c.startAt)}{c.closedAt ? ` — ${fmtDayMonth(c.closedAt)}` : ""}</td>
                    <td><span className={`status ${c.status === "ACTIVE" ? "ok" : "grey"}`}>{c.status === "ACTIVE" ? "Действует" : "Закрыт"}</span></td>
                    <td style={{ textAlign: "right" }}>
                      <Link href={`/contracts/${c.id}`} className="link">{c.rentalImport ? "Бумажный договор" : "Документы"}</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {active?.rentalImport && (
            <section className="card pad facts" aria-label="Данные переноса">
              <div className="f"><span>Начало аренды</span><b>{fmtDate(active.startAt)}</b></div>
              <div className="f"><span>Расчётный период</span><b>{active.periodDays} дн.</b></div>
              <div className="f"><span>Оплаченный период</span><b>{active.rentalImport.paidFrom && active.rentalImport.paidThrough
                ? `${fmtDate(active.rentalImport.paidFrom)} — ${fmtDate(active.rentalImport.paidThrough)}` : "—"}</b></div>
              <div className="f"><span>Начальный долг</span><b>{rub(active.rentalImport.openingDebt)}</b></div>
              <div className="f"><span>Первое начисление в CRM</span><b>{fmtDate(active.rentalImport.nextChargeAt)}</b></div>
            </section>
          )}

          <section className="card table-wrap" aria-label="Начисления и оплаты">
            <h2 className="h2" style={{ padding: "22px 20px 6px" }}>Начисления и оплаты</h2>
            {balance.penalties > 0 && <div className="soft small" style={{ padding: "4px 20px 8px" }}>
              Аренда {rub(balance.rent)} · Штрафы {rub(balance.penalties)}
              {balance.opening > 0 && ` · Начальный долг ${rub(balance.opening)}`} · Всего {rub(balance.total)}
            </div>}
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
                      <td className="soft">{ch.kind === "OPENING_BALANCE" ? "Начальный долг" : ch.kind === "PENALTY"
                        ? <Link className="link" href={`/contracts/${ch.contractId}#penalties`}>Штраф · {fmtDayMonth(ch.dueAt)}</Link>
                        : fmtDayMonth(ch.dueAt)}</td>
                      <td className="soft">{ch.bike}</td>
                      <td className="num">{rub(ch.amount)}{ch.paid > 0 && left > 0 ? <span className="muted small" style={{ fontWeight: 500 }}> · внесено {rub(ch.paid)}</span> : null}</td>
                      <td><span className={`status ${st.tone}`}>{ch.kind === "PENALTY" && ch.amount === 0 ? "Списан" : st.text}</span></td>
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
          {!!receipts.length && (
            <section className="card table-wrap" aria-label="Проведённые оплаты">
              <h2 className="h2" style={{ padding: "22px 20px 6px" }}>Проведённые оплаты</h2>
              <table className="table">
                <thead><tr><th>Дата</th><th>Сумма</th><th>Способ</th><th>Провёл</th></tr></thead>
                <tbody>
                  {receipts.map((receipt) => (
                    <tr key={receipt.id}>
                      <td className="soft">{fmtDayMonth(receipt.createdAt)} · {fmtTime(receipt.createdAt)}</td>
                      <td className="num">{rub(receipt.amount)}</td>
                      <td>{METHODS[receipt.method] ?? receipt.method}</td>
                      <td>{receipt.actorName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
