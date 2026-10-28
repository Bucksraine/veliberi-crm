import type { Metadata } from "next";
import { db } from "@/lib/db";
import { debtors } from "@/lib/billing";
import { addDays, fmtDayMonthLong, fmtDayMonth, fmtTime, startOfDay } from "@/lib/dates";
import { botStats } from "@/lib/stats";
import { getBotSettings } from "@/lib/bot/reminders";
import { beforeText, overdueText } from "@/lib/bot/messages";
import { botEnabled } from "@/lib/bot/send";
import { companySettings } from "@/lib/settings";
import { BotRules } from "./BotRules";
import { SettingsForms } from "./SettingsForms";
import { SbpCard } from "./SbpCard";
import { getSbp, isNspkLink } from "@/lib/sbp";

export const metadata: Metadata = { title: "Telegram-бот" };

/** Telegram-HTML (<b>) → JSX для превью. Текст наш, но всё равно не используем dangerouslySetInnerHTML. */
function Rich({ html }: { html: string }) {
  const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return <>{html.split(/(<b>.*?<\/b>)/g).map((p, i) => (p.startsWith("<b>") ? <b key={i}>{unesc(p.slice(3, -4))}</b> : unesc(p)))}</>;
}

const KIND: Record<string, string> = { before: "За день", due: "В день оплаты", overdue: "Просрочка", manual: "Вручную", admin: "Администратору", incoming: "От курьера", reply: "Как оплатить" };
const STATUS: Record<string, { text: string; tone: string }> = {
  SENT: { text: "доставлено", tone: "ok" },
  SIMULATED: { text: "симуляция", tone: "grey" },
  FAILED: { text: "ошибка", tone: "debt" },
};

export default async function BotPage() {
  const now = new Date();
  const [stats, settings, debts, log, company, sbp] = await Promise.all([
    botStats(now),
    getBotSettings(),
    debtors(now),
    db.botMessage.findMany({ orderBy: { createdAt: "desc" }, take: 15, include: { client: true } }),
    companySettings(),
    getSbp(),
  ]);
  const payLabel = sbp.link ? "Оплатить по СБП" : "Оплатить";

  // Превью строим на реальном курьере: первый должник или любой клиент с договором.
  const sample = debts[0]
    ? { name: debts[0].clientName, bike: debts[0].bikeCode, amount: debts[0].sum }
    : await db.contract
        .findFirst({ where: { status: "ACTIVE" }, include: { client: true, bike: true } })
        .then((c) => (c ? { name: c.client.fullName, bike: c.bike.code, amount: c.price } : { name: "Алишер Каримов", bike: "VB-031", amount: 4000 }));
  const d0 = startOfDay(now);
  const due = addDays(d0, 1);
  const enabled = botEnabled();
  const username = process.env.TELEGRAM_BOT_USERNAME || "velibery_pay_bot";

  return (
    <main className="main" style={{ gap: 24 }}>
      <div className="titles" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <h1 className="h1">Telegram-бот</h1>
        <span className="sub">Сам напоминает курьерам об оплате. Вам больше не нужно звонить должникам</span>
      </div>

      <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <div className="kpi compact"><span className="label">Напоминаний за неделю</span><span className="value">{stats.reminders}</span></div>
        <div className="kpi compact"><span className="label">Оплатили после напоминания</span><span className="value" style={{ color: "var(--green-700)" }}>{stats.paidShare}%</span></div>
        <div className="kpi compact"><span className="label">Курьеров подключено к боту</span><span className="value">{stats.linkedClients} из {stats.activeClients}</span></div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 360px", minWidth: 0, display: "flex", flexDirection: "column", gap: 20 }}>
          <section aria-label="Настройки напоминаний" className="card pad-lg" style={{ display: "flex", flexDirection: "column", gap: 4, boxShadow: "none" }}>
            <h2 className="h2" style={{ marginBottom: 12 }}>Когда писать курьеру</h2>
            <BotRules settings={settings} />
            <div className="note-box" style={{ marginTop: 12 }}>
              Курьер подключается к боту один раз — по QR-коду в договоре. Дальше бот знает его велосипед, тариф и дату оплаты из CRM.
            </div>
          </section>

          <section aria-label="Оплата по СБП" className="card pad-lg" style={{ display: "flex", flexDirection: "column", gap: 12, boxShadow: "none" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
              <h2 className="h2">Оплата по СБП</h2>
              <span className={`status ${sbp.link ? "ok" : "soon"}`}>{sbp.link ? "кнопка оплаты включена" : "QR не загружен"}</span>
            </div>
            <SbpCard link={sbp.link} hasImage={sbp.hasImage} nspk={!!sbp.link && isNspkLink(sbp.link)} />
          </section>

          <section aria-label="Подключение" className="card pad-lg" style={{ display: "flex", flexDirection: "column", gap: 12, boxShadow: "none" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
              <h2 className="h2">Подключение</h2>
              <span className={`status ${enabled ? "ok" : "soon"}`}>{enabled ? `@${username} работает` : "режим симуляции"}</span>
            </div>
            <span className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
              {enabled
                ? "Сообщения уходят курьерам в Telegram. Ответы и нажатия «Уже оплатил» появляются в журнале и колокольчике."
                : "Токен бота не задан: напоминания формируются по расписанию и пишутся в журнал, но в Telegram не уходят. Чтобы включить — создайте бота у @BotFather и пропишите TELEGRAM_BOT_TOKEN в .env."}
            </span>
            <SettingsForms payInstructions={settings.payInstructions} requisites={company.requisites} city={company.city} />
          </section>
        </div>

        <section aria-label="Как это видит курьер" style={{ flex: "0 1 380px", minWidth: 300, display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 13, color: "var(--text-2)", fontWeight: 600 }}>Так это видит курьер</span>
          <div className="phone">
            <div className="screen">
              <div className="head">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <div className="logo"><img src="/logo.png" alt="" /></div>
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ fontSize: 14, fontWeight: 700 }}>Велибери · оплаты</span>
                  <span style={{ fontSize: 12, color: "var(--text-2)" }}>бот</span>
                </div>
              </div>
              <div className="chat">
                {settings.remindBefore && (
                  <>
                    <span className="date">{fmtDayMonthLong(d0)}</span>
                    <div className="bubble">
                      <Rich html={beforeText({ ...sample, dueAt: due, tariffCode: "week" })} />
                      <time>{settings.sendHour}:00</time>
                    </div>
                    <div className="bot-buttons"><span>{payLabel}</span><span>Уже оплатил</span></div>
                  </>
                )}
                {settings.remindOverdue && (
                  <>
                    <span className="date" style={{ marginTop: 6 }}>{fmtDayMonthLong(addDays(d0, 2))}</span>
                    <div className="bubble">
                      <Rich html={overdueText({ name: sample.name, bike: sample.bike, debt: sample.amount, days: 1 })} />
                      <time>{settings.sendHour}:00</time>
                    </div>
                  </>
                )}
                <div className="bubble me">Оплатил ✅<time>12:41</time></div>
              </div>
            </div>
          </div>
        </section>
      </div>

      <section aria-label="Журнал сообщений" className="card table-wrap">
        <h2 className="h2" style={{ padding: "22px 20px 6px" }}>Журнал сообщений</h2>
        <table className="table" style={{ minWidth: 760 }}>
          <thead><tr><th>Когда</th><th>Кому</th><th>Тип</th><th>Текст</th><th>Статус</th></tr></thead>
          <tbody>
            {log.map((m) => (
              <tr key={m.id}>
                <td className="soft" style={{ whiteSpace: "nowrap" }}>{fmtDayMonth(m.createdAt)} · {fmtTime(m.createdAt)}</td>
                <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{m.client?.fullName ?? (m.kind === "admin" ? "Администратор" : "—")}</td>
                <td className="soft" style={{ whiteSpace: "nowrap" }}>{KIND[m.kind] ?? m.kind}</td>
                <td className="soft" style={{ maxWidth: 420, fontSize: 13 }} title={m.error ?? undefined}><Rich html={m.text} /></td>
                <td><span className={`status ${STATUS[m.status]?.tone ?? "grey"}`}>{m.direction === "in" ? "входящее" : STATUS[m.status]?.text ?? m.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!log.length && <div className="empty">Сообщений пока не было</div>}
      </section>
    </main>
  );
}
