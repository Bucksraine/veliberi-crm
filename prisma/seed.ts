import "dotenv/config";
import bcrypt from "bcryptjs";
import { db } from "../src/lib/db";
import { addDays, DAY_MS, startOfDay } from "../src/lib/dates";
import { MAP_BOUNDS, WAREHOUSE, clampToMap } from "../src/lib/geo";
import { ensureCharges, newLinkCode, periodWords } from "../src/lib/billing";
import { beforeText, overdueText } from "../src/lib/bot/messages";
import { rub } from "../src/lib/money";
import { syncAllLocks } from "../src/lib/payments";

// Демо-данные строятся относительно «сегодня», чтобы система всегда выглядела живой.
// Повторный запуск полностью пересоздаёт данные (кроме пользователей).

let seed = 20261025;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const at = (day: Date, h: number, m = 0) => new Date(day.getTime() + (h * 60 + m) * 60_000);

const now = new Date();
const T = startOfDay(now);

const pctToLatLng = (x: number, y: number) => ({
  lat: MAP_BOUNDS.north - (y / 100) * (MAP_BOUNDS.north - MAP_BOUNDS.south),
  lng: MAP_BOUNDS.west + (x / 100) * (MAP_BOUNDS.east - MAP_BOUNDS.west),
});

type Spec = {
  name: string;
  phone: string;
  bike: string;
  tariff: "day" | "week" | "month";
  startOffset: number; // дней назад
  debt?: number; // недоплата по последнему прошедшему сроку
  linked?: boolean;
  tg?: string; // @username, внесённый заранее
  pos?: [number, number]; // % на подложке
};

// Клиенты из макета — с теми же долгами и позициями.
const fixed: Spec[] = [
  { name: "Алишер Каримов", phone: "+7 901 318-12-40", bike: "VB-031", tariff: "week", startOffset: 27, debt: 4000, pos: [31.7, 47.1] },
  { name: "Дмитрий Смирнов", phone: "+7 915 204-77-05", bike: "VB-019", tariff: "week", startOffset: 24, debt: 2000, pos: [75, 85.7] },
  { name: "Руслан Магомедов", phone: "+7 926 551-41-27", bike: "VB-022", tariff: "week", startOffset: 16, debt: 1500, pos: [22.5, 65.7] },
  { name: "Иван Петров", phone: "+7 903 870-19-80", bike: "VB-037", tariff: "day", startOffset: 8, debt: 600, linked: false, tg: "ivan_petrov_kur" },
  { name: "Олег Никитин", phone: "+7 977 112-08-55", bike: "VB-040", tariff: "week", startOffset: 15, debt: 4000 },
  { name: "Тимур Абдуллаев", phone: "+7 985 663-30-18", bike: "VB-014", tariff: "month", startOffset: 38, pos: [58.3, 60] },
  { name: "Сергей Волков", phone: "+7 916 554-54-91", bike: "VB-027", tariff: "week", startOffset: 13, pos: [68.3, 32.9] },
  { name: "Бахтиёр Юсупов", phone: "+7 999 402-08-63", bike: "VB-008", tariff: "month", startOffset: 43, linked: false, pos: [52.5, 74.3] },
  { name: "Андрей Козлов", phone: "+7 905 771-66-34", bike: "VB-002", tariff: "week", startOffset: 11, pos: [40, 20] },
];

const FIRST = ["Азамат", "Шерзод", "Максим", "Никита", "Жасур", "Артём", "Улугбек", "Кирилл", "Фарход", "Егор", "Рустам", "Павел", "Достон", "Михаил", "Санжар", "Илья", "Акмаль", "Даниил", "Тимофей", "Зафар", "Роман", "Бекзод", "Алексей", "Ильдар", "Вадим", "Мурат", "Георгий", "Нурлан", "Степан", "Эльдар", "Денис", "Ахмед", "Владислав", "Игорь"];
const LAST = ["Рахимов", "Иванов", "Кузнецов", "Ахмедов", "Соколов", "Попов", "Назаров", "Лебедев", "Исмаилов", "Новиков", "Морозов", "Холматов", "Фёдоров", "Алиев", "Егоров", "Каримов", "Орлов", "Мирзоев", "Белов", "Тихонов", "Саидов", "Захаров", "Гусейнов", "Комаров", "Юлдашев", "Зайцев", "Беляев", "Шарипов", "Медведев", "Турсунов", "Ершов", "Абдуллаев", "Никитин", "Сафаров"];

const STOCK = ["VB-045", "VB-011", "VB-050", "VB-005", "VB-017", "VB-033", "VB-041", "VB-048"];
const code = (n: number) => `VB-${String(n).padStart(3, "0")}`;
const phone = () => `+7 9${Math.floor(rnd() * 90 + 10)} ${Math.floor(rnd() * 900 + 100)}-${Math.floor(rnd() * 90 + 10)}-${Math.floor(rnd() * 90 + 10)}`;
const passport = () => `45 ${Math.floor(rnd() * 90 + 10)} ${Math.floor(rnd() * 900000 + 100000)}`;

async function main() {
  console.log("Очищаю данные…");
  await db.botMessage.deleteMany();
  await db.paymentIntent.deleteMany();
  await db.loginCode.deleteMany();
  await db.payment.deleteMany();
  await db.charge.deleteMany();
  await db.contract.deleteMany();
  await db.gpsPoint.deleteMany();
  await db.bikeEvent.deleteMany();
  await db.bike.deleteMany();
  await db.client.deleteMany();
  await db.tariff.deleteMany();
  await db.botSettings.deleteMany();
  await db.bikeModel.deleteMany();
  await db.rentalPoint.deleteMany();

  const login = process.env.ADMIN_LOGIN || "admin";
  const password = process.env.ADMIN_PASSWORD || "velibery2026";
  await db.user.upsert({
    where: { login },
    update: {},
    create: { login, name: "Администратор", passwordHash: await bcrypt.hash(password, 10) },
  });

  const tariffs = {
    day: await db.tariff.create({ data: { code: "day", name: "День", price: 600, periodDays: 1, unitText: "в сутки", sortOrder: 3 } }),
    week: await db.tariff.create({ data: { code: "week", name: "Неделя", price: 4000, periodDays: 7, unitText: "в неделю", sortOrder: 1 } }),
    month: await db.tariff.create({ data: { code: "month", name: "Месяц", price: 14000, periodDays: 30, unitText: "в месяц", sortOrder: 2 } }),
  };
  await db.botSettings.create({ data: { id: 1 } });

  // Точки выдачи (демо: склад из макета и три точки у метро — настоящие адреса даст Велибери).
  const points = [
    await db.rentalPoint.create({ data: { name: "Велибери · Склад", address: "ул. Академика Волгина, 21", lat: 55.6449, lng: 37.5176, sortOrder: 1 } }),
    await db.rentalPoint.create({ data: { name: "Велибери · Тёплый Стан", address: "у м. Тёплый Стан", lat: 55.6189, lng: 37.5056, hours: "Ежедневно 10:00–20:00", sortOrder: 2 } }),
    await db.rentalPoint.create({ data: { name: "Велибери · Профсоюзная", address: "у м. Профсоюзная", lat: 55.6777, lng: 37.5627, hours: "Ежедневно 10:00–20:00", sortOrder: 3 } }),
    await db.rentalPoint.create({ data: { name: "Велибери · Юго-Западная", address: "у м. Юго-Западная", lat: 55.6634, lng: 37.483, hours: "Пн–Сб 10:00–19:00", sortOrder: 4 } }),
  ];
  // Модель (демо-характеристики — заменятся на настоящие). Фото — реальный байк парка.
  const models = {
    courier: await db.bikeModel.create({
      data: { name: "Велибери Курьер", tagline: "Курьерский электробайк с корзиной и багажником", image: "/bikes/moped.png", speedKmh: 25, rangeKm: 70, battery: "48 В · 20 А·ч", motorW: 500, weightKg: 28, maxLoadKg: 150, sortOrder: 1 },
    }),
  };

  // Велосипеды: 50 штук, 8 на складе. Свободные расставлены по точкам.
  const bikes = new Map<string, number>();
  for (let i = 1; i <= 50; i++) {
    const c = code(i);
    const stockIdx = STOCK.indexOf(c);
    const b = await db.bike.create({
      data: {
        code: c,
        status: "STOCK",
        lat: WAREHOUSE.lat,
        lng: WAREHOUSE.lng,
        battery: 70 + Math.floor(rnd() * 30),
        bikeModelId: models.courier.id,
        pointId: points[stockIdx >= 0 ? stockIdx % points.length : 0].id,
        createdAt: addDays(T, -90),
      },
    });
    bikes.set(b.code, b.id);
  }

  // Остальные активные клиенты — случайные, без долгов.
  const used = new Set([...fixed.map((f) => f.bike), ...STOCK]);
  const free = [...bikes.keys()].filter((c) => !used.has(c));
  const names = new Set(fixed.map((f) => f.name));
  const specs: Spec[] = [...fixed];
  let unlinkedLeft = 1; // в итоге 47 из 50 подключены к боту
  for (const bike of free) {
    let name: string;
    do name = `${pick(FIRST)} ${pick(LAST)}`;
    while (names.has(name));
    names.add(name);
    const r = rnd();
    const tariff = r < 0.72 ? "week" : r < 0.9 ? "month" : "day";
    const linked = unlinkedLeft > 0 && rnd() < 0.08 ? (unlinkedLeft--, false) : true;
    specs.push({ name, phone: phone(), bike, tariff, startOffset: 2 + Math.floor(rnd() * 55), linked });
  }

  // Прошлые клиенты: вернули велосипеды, всё оплачено.
  const past: Spec[] = STOCK.map((bike) => {
    let name: string;
    do name = `${pick(FIRST)} ${pick(LAST)}`;
    while (names.has(name));
    names.add(name);
    return { name, phone: phone(), bike, tariff: "week", startOffset: 50 + Math.floor(rnd() * 30) };
  });

  // Номера договоров — по дате начала.
  const all = [...past.map((s) => ({ s, past: true })), ...specs.map((s) => ({ s, past: false }))].sort(
    (a, b) => b.s.startOffset - a.s.startOffset,
  );
  let number = 90;
  const active: { contractId: number; spec: Spec; clientId: number; bikeId: number }[] = [];
  for (const { s, past: isPast } of all) {
    const t = tariffs[s.tariff];
    const linked = s.linked ?? true;
    const client = await db.client.create({
      data: {
        fullName: s.name,
        passport: passport(),
        phone: s.phone,
        botLinkCode: newLinkCode(),
        telegramUsername: s.tg ?? null,
        telegramChatId: linked && !isPast ? `demo:${number}` : null,
        botLinkedAt: linked && !isPast ? at(addDays(T, -s.startOffset), 12) : null,
        createdAt: at(addDays(T, -s.startOffset), 9),
      },
    });
    const startAt = at(addDays(T, -s.startOffset), 9, 12);
    const bikeId = bikes.get(s.bike)!;
    const contract = await db.contract.create({
      data: {
        number: number++,
        clientId: client.id,
        bikeId,
        tariffId: t.id,
        price: t.price,
        periodDays: t.periodDays,
        startAt,
        status: isPast ? "CLOSED" : "ACTIVE",
        closedAt: isPast ? addDays(startAt, 14 + Math.floor(rnd() * 10)) : null,
        createdAt: startAt,
      },
    });
    await db.bikeEvent.create({ data: { bikeId, kind: "issued", text: `Выдан по договору № ${contract.number}`, createdAt: startAt } });
    if (isPast) {
      // Закрытый договор: две оплаченные недели и возврат.
      for (let k = 0; k < 2; k++) {
        const ps = addDays(startOfDay(startAt), k * 7);
        const ch = await db.charge.create({
          data: { contractId: contract.id, periodStart: ps, periodEnd: addDays(ps, 7), dueAt: ps, amount: t.price, paid: t.price, paidAt: at(ps, 11) },
        });
        await db.payment.create({ data: { contractId: contract.id, chargeId: ch.id, amount: t.price, paidAt: at(ps, 11), createdBy: "seed" } });
      }
      await db.bikeEvent.create({ data: { bikeId, kind: "returned", text: `Принят на склад, договор № ${contract.number} закрыт`, createdAt: contract.closedAt! } });
    } else {
      active.push({ contractId: contract.id, spec: s, clientId: client.id, bikeId });
    }
  }

  console.log("Начисления и оплаты…");
  await ensureCharges(now);

  for (const a of active) {
    const t = tariffs[a.spec.tariff];
    const charges = await db.charge.findMany({ where: { contractId: a.contractId }, orderBy: { dueAt: "asc" } });
    const pastDue = charges.filter((c) => c.dueAt < T);
    const debtCharge = a.spec.debt ? pastDue[pastDue.length - 1] : undefined;
    for (const c of charges) {
      const isToday = c.dueAt.getTime() === T.getTime();
      let paid = 0;
      if (c.dueAt < T) paid = c.id === debtCharge?.id ? c.amount - a.spec.debt! : c.amount;
      // Дневной тариф должника и сегодняшние сроки: часть курьеров уже оплатила с утра.
      else if (isToday && !a.spec.debt && rnd() < 0.55 && now.getTime() - T.getTime() > 10 * 3600_000) paid = c.amount;
      if (!paid) continue;
      // Платят обычно в день срока, иногда накануне.
      const payDay = rnd() < 0.3 ? addDays(c.dueAt, -1) : c.dueAt;
      const paidAt = new Date(Math.min(at(payDay, 9 + Math.floor(rnd() * 10), Math.floor(rnd() * 60)).getTime(), now.getTime() - 60_000));
      await db.charge.update({ where: { id: c.id }, data: { paid, paidAt: paid >= c.amount ? paidAt : null } });
      await db.payment.create({
        data: { contractId: a.contractId, chargeId: c.id, amount: paid, method: rnd() < 0.7 ? "transfer" : "cash", paidAt, createdBy: "seed" },
      });
      await db.bikeEvent.create({
        data: {
          bikeId: a.bikeId,
          kind: "payment",
          text: paid >= c.amount ? `Оплата ${rub(paid)} ${periodWords(t.code).for}` : `Оплата ${rub(paid)} (частично)`,
          createdAt: paidAt,
        },
      });
    }

    // Журнал бота: напоминание за день до каждого срока за последние 2 недели.
    if (a.spec.linked !== false) {
      const client = await db.client.findUniqueOrThrow({ where: { id: a.clientId } });
      for (const c of charges.filter((c) => c.dueAt >= addDays(T, -14) && c.dueAt <= addDays(T, 1))) {
        const sentAt = at(addDays(c.dueAt, -1), 10);
        if (sentAt > now) continue;
        await db.botMessage.create({
          data: {
            clientId: a.clientId,
            chargeId: c.id,
            kind: "before",
            text: beforeText({ name: client.fullName, bike: a.spec.bike, amount: c.amount, dueAt: c.dueAt, tariffCode: t.code }),
            status: "SIMULATED",
            createdAt: sentAt,
          },
        });
      }
      if (debtCharge) {
        const days = Math.round((T.getTime() - debtCharge.dueAt.getTime()) / DAY_MS);
        for (let d = 1; d <= days; d++) {
          const sentAt = at(addDays(debtCharge.dueAt, d), 10);
          if (sentAt > now) continue;
          await db.botMessage.create({
            data: {
              clientId: a.clientId,
              chargeId: debtCharge.id,
              kind: "overdue",
              text: overdueText({ name: client.fullName, bike: a.spec.bike, debt: a.spec.debt!, days: d }),
              status: "SIMULATED",
              createdAt: sentAt,
            },
          });
          await db.bikeEvent.create({ data: { bikeId: a.bikeId, kind: "reminder", text: "Бот отправил напоминание об оплате", createdAt: sentAt } });
        }
      }
    }

    // GPS: позиция и трек за сегодня — утром со склада или от дома курьера.
    const target = a.spec.pos ? pctToLatLng(...a.spec.pos) : pctToLatLng(10 + rnd() * 80, 10 + rnd() * 80);
    const fromWarehouse = a.spec.bike === "VB-031" || rnd() < 0.3;
    const start = fromWarehouse ? WAREHOUSE : clampToMap(target.lat + (rnd() - 0.5) * 0.02, target.lng + (rnd() - 0.5) * 0.03);
    // Трек заканчивается «сейчас» и начинается не раньше полуночи — карточка показывает маршрут за сегодня.
    const end = new Date(now.getTime() - 2 * 60_000);
    const startTime = new Date(Math.max(T.getTime() + 60_000, end.getTime() - 5 * 3600_000));
    const steps = 14;
    let km = 0;
    let prev = start;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      // Ломаная с поворотами «по кварталам»: сначала по одной оси, потом по другой.
      const fx = Math.min(1, f * 1.6);
      const fy = Math.max(0, f * 1.6 - 0.6);
      const p = clampToMap(
        start.lat + (target.lat - start.lat) * Math.min(1, fy) + (i > 0 && i < steps ? (rnd() - 0.5) * 0.0015 : 0),
        start.lng + (target.lng - start.lng) * fx + (i > 0 && i < steps ? (rnd() - 0.5) * 0.0015 : 0),
        0.02,
      );
      km += Math.hypot((p.lat - prev.lat) * 111, (p.lng - prev.lng) * 63);
      prev = p;
      await db.gpsPoint.create({
        data: { bikeId: a.bikeId, lat: p.lat, lng: p.lng, recordedAt: new Date(startTime.getTime() + (end.getTime() - startTime.getTime()) * f) },
      });
    }
    await db.bike.update({
      where: { id: a.bikeId },
      data: {
        status: "RENTED",
        lat: prev.lat,
        lng: prev.lng,
        battery: a.spec.bike === "VB-031" ? 64 : 25 + Math.floor(rnd() * 70),
        mileageToday: a.spec.bike === "VB-031" ? 18 : Math.round((km + rnd() * 20) * 10) / 10,
        gpsUpdatedAt: end,
      },
    });
  }

  // Закрепляем «Срок оплаты прошёл» в истории.
  await ensureCharges(now);

  // Кабинет курьера: у Тимура две карты, основная — для автоплатежа, контакты заполнены.
  const timur = await db.client.findFirstOrThrow({ where: { fullName: "Тимур Абдуллаев" } });
  await db.client.update({
    where: { id: timur.id },
    data: { autopay: true, whatsapp: "+7 985 663-30-18", vk: "vk.com/timur_courier", consentAt: addDays(T, -38) },
  });
  await db.paymentCard.createMany({
    data: [
      { clientId: timur.id, token: "demo_seed_1", brand: "mir", last4: "2201", expMonth: 3, expYear: 2030, isDefault: true },
      { clientId: timur.id, token: "demo_seed_2", brand: "visa", last4: "4242", expMonth: 12, expYear: 2028 },
    ],
  });
  // Горячая линия (демо-номер) — меняется в CRM на экране «Telegram-бот».
  await db.setting.upsert({ where: { key: "company.hotline" }, update: {}, create: { key: "company.hotline", value: "+7 800 000-00-00" } });
  await db.client.updateMany({ where: { fullName: "Алишер Каримов" }, data: { telegramUsername: "alisher_k", whatsapp: "+7 901 318-12-40" } });
  // Должники с просрочкой от 3 дней — запуск заблокирован.
  await syncAllLocks(now);

  const [c, b, ch] = await Promise.all([db.client.count(), db.bike.count({ where: { status: "RENTED" } }), db.charge.count()]);
  console.log(`Готово: клиентов ${c}, в аренде ${b}, начислений ${ch}. Вход: ${login} / ${password}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
