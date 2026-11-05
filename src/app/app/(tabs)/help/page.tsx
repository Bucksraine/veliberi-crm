import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft, Clock, MapPin, Navigation, Phone, Send, Wrench } from "lucide-react";
import { db } from "@/lib/db";
import { requireCourier } from "@/lib/courier";
import { companySettings } from "@/lib/settings";
import { getBotSettings } from "@/lib/bot/reminders";
import { botLink } from "@/lib/bot/messages";

export const metadata: Metadata = { title: "Помощь" };

const tel = (p: string) => `tel:${p.replace(/[^\d+]/g, "")}`;

/** Поддержка: горячая линия, чат, точки с телефонами и ответы на частые вопросы. */
export default async function HelpPage() {
  const me = await requireCourier();
  const [company, points, settings, rental] = await Promise.all([
    companySettings(),
    db.rentalPoint.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    getBotSettings(),
    db.contract.findFirst({ where: { clientId: me.id, status: "ACTIVE" }, select: { id: true } }),
  ]);

  const faq: [string, string][] = [
    ["Как оплатить аренду?", "Во вкладке «Оплата»: картой в одно касание или по СБП из приложения любого банка. Включите автоплатёж — аренда спишется сама в день оплаты."],
    ["Почему байк заблокирован?", `Запуск блокируется, если аренда не оплачена ${settings.blockAfterDays} дня. Блокировка срабатывает только когда байк стоит. Оплатите долг — байк разблокируется сразу.`],
    ["Сел аккумулятор", "В комплекте два аккумулятора. Поставьте второй, а первый зарядите. Если оба не держат заряд — нажмите «Поломка», заменим."],
    ["Байк сломался", "Нажмите «Поломка» на главном экране и выберите, что случилось. Механик свяжется с вами в течение 15 минут."],
    ["Как сдать байк?", "Приезжайте на любую точку в часы работы, без записи. Привезите комплект: байк, 2 аккумулятора и зарядку."],
    ["Что такое «Охрана»?", "Поставьте байк на охрану, когда отходите с заказом. Если его сдвинут — придёт тревога вам и в Велибери."],
  ];

  return (
    <>
      <header className="m-head">
        <div className="m-head-row">
          <Link href="/app" className="m-back" aria-label="Назад"><ArrowLeft size={20} aria-hidden /></Link>
        </div>
        <h1>Помощь</h1>
        <span className="over">Поддержка Велибери на связи каждый день</span>
      </header>
      <div className="m-body">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
          {company.hotline ? (
            <a href={tel(company.hotline)} className="m-action" style={{ minHeight: 104 }}>
              <Phone size={28} aria-hidden />
              <span>Горячая линия<br /><span className="m-sub" style={{ fontSize: 12 }}>{company.hotline}</span></span>
            </a>
          ) : null}
          <a href={botLink(me.botLinkCode)} target="_blank" rel="noreferrer" className="m-action" style={{ minHeight: 104 }}>
            <Send size={28} aria-hidden />
            <span>Чат в Telegram<br /><span className="m-sub" style={{ fontSize: 12 }}>ответим в течение 5 минут</span></span>
          </a>
          {rental && (
            <Link href="/app/breakdown" className="m-action warn" style={{ minHeight: 104, gridColumn: company.hotline ? "1 / -1" : undefined }}>
              <Wrench size={28} aria-hidden />
              Сообщить о поломке
            </Link>
          )}
        </div>

        <h2 className="m-section-title">Точки</h2>
        <div className="m-card tight">
          {points.map((p) => (
            <div key={p.id} className="m-item" style={{ alignItems: "flex-start" }}>
              <span className="m-ico green"><MapPin size={20} aria-hidden /></span>
              <span className="grow">
                <b>{p.name.replace(/^Велибери ·\s*/, "")}</b>
                <span>{p.address}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}><Clock size={13} aria-hidden /> {p.hours}</span>
                <span style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <a className="m-btn sm dark" href={tel(p.phone || company.hotline)} aria-disabled={!(p.phone || company.hotline)}>
                    <Phone size={16} aria-hidden /> Позвонить
                  </a>
                  <a className="m-btn sm dark" href={`https://yandex.ru/maps/?rtext=~${p.lat},${p.lng}&rtt=auto`} target="_blank" rel="noreferrer">
                    <Navigation size={16} aria-hidden /> Маршрут
                  </a>
                </span>
              </span>
            </div>
          ))}
        </div>

        <h2 className="m-section-title">Частые вопросы</h2>
        <div className="m-card tight m-faq">
          {faq.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </div>
    </>
  );
}
