import { Bot, InputFile, type Context } from "grammy";
import { getSbp, getSbpImage } from "../sbp";
import { db } from "../db";
import { rub } from "../money";
import { chargeState, overdueDays } from "../billing";
import { firstName, PAY_BUTTONS, payText } from "./messages";
import { getBotSettings } from "./reminders";
import { sendToAdmin } from "./send";
import { normalizeTgUsername } from "../format";

async function logIncoming(clientId: number | null, text: string) {
  await db.botMessage.create({ data: { clientId, kind: "incoming", direction: "in", text, status: "SENT" } });
}

/** Сводка по долгу/следующей оплате курьера — ответ на /start и /debt. */
async function statusText(clientId: number): Promise<string> {
  const contracts = await db.contract.findMany({
    where: { clientId, OR: [{ status: "ACTIVE" }, { charges: { some: { paidAt: null } } }] },
    include: { bike: true, charges: { where: { paidAt: null }, orderBy: { dueAt: "asc" } } },
  });
  if (!contracts.length) return "Активных договоров нет. Если это ошибка — напишите администратору.";
  const now = new Date();
  return contracts
    .map((c) => {
      const overdue = c.charges.filter((ch) => chargeState(ch, now) === "overdue");
      if (overdue.length) {
        const sum = overdue.reduce((s, ch) => s + ch.amount - ch.paid, 0);
        return `<b>${c.bike.code}</b>: долг ${rub(sum)}, просрочено ${overdueDays(overdue[0].dueAt, now)} дн.`;
      }
      const next = c.charges[0];
      return next
        ? `<b>${c.bike.code}</b>: следующая оплата ${rub(next.amount - next.paid)} — ${next.dueAt.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })}`
        : `<b>${c.bike.code}</b>: всё оплачено ✅`;
    })
    .join("\n");
}

/** Привязка чата к клиенту. Один чат — один клиент: у прежнего владельца чат отвязывается. */
async function linkChat(clientId: number, chatId: string, username: string | null, how: string) {
  await db.client.updateMany({ where: { telegramChatId: chatId, NOT: { id: clientId } }, data: { telegramChatId: null } });
  const client = await db.client.findUniqueOrThrow({ where: { id: clientId } });
  // Запоминаем username, если в CRM его не было и он не занят другим клиентом.
  const takeUsername =
    username && !client.telegramUsername && !(await db.client.findUnique({ where: { telegramUsername: username } }));
  await db.client.update({
    where: { id: clientId },
    data: { telegramChatId: chatId, botLinkedAt: new Date(), ...(takeUsername ? { telegramUsername: username } : {}) },
  });
  await logIncoming(clientId, `/start — подключился к боту (${how})`);
  return client;
}

/** Клиент, которого администратор заранее внёс с этим @username и который ещё не подключён. */
async function findByUsername(username: string | null) {
  if (!username) return null;
  return db.client.findFirst({ where: { telegramUsername: username, telegramChatId: null } });
}

export function createBot(token: string): Bot {
  const bot = new Bot(token);

  const welcome = async (ctx: Context, clientId: number, name: string) =>
    ctx.reply(`Готово, ${firstName(name)}! Бот подключён — будем напоминать об оплате заранее.\n\n${await statusText(clientId)}`, { parse_mode: "HTML" });

  // Подключение: по коду из QR/ссылки договора (t.me/<bot>?start=<код>) или по @username, внесённому в CRM.
  bot.command("start", async (ctx) => {
    const code = ctx.match?.trim();
    const chatId = String(ctx.chat.id);
    const username = normalizeTgUsername(ctx.from?.username);

    const byCode = code ? await db.client.findUnique({ where: { botLinkCode: code } }) : null;
    if (byCode) {
      await linkChat(byCode.id, chatId, username, "QR из договора");
      return welcome(ctx, byCode.id, byCode.fullName);
    }
    const known = await db.client.findUnique({ where: { telegramChatId: chatId } });
    if (known) return ctx.reply(await statusText(known.id), { parse_mode: "HTML" });

    const byName = await findByUsername(username);
    if (byName) {
      await linkChat(byName.id, chatId, username, `по @${username}`);
      return welcome(ctx, byName.id, byName.fullName);
    }
    return ctx.reply(
      code
        ? "Код не найден. Отсканируйте QR-код из договора ещё раз или обратитесь к администратору."
        : "Здравствуйте! Не нашли вас в базе Велибери. Отсканируйте QR-код из договора или попросите администратора указать ваш Telegram в карточке.",
    );
  });

  bot.command("debt", async (ctx) => {
    const client = await db.client.findUnique({ where: { telegramChatId: String(ctx.chat.id) } });
    if (!client) return ctx.reply("Вы ещё не подключены. Отсканируйте QR-код из договора.");
    await ctx.reply(await statusText(client.id), { parse_mode: "HTML" });
  });

  // Помогает администратору узнать свой chat_id для TELEGRAM_ADMIN_CHAT_ID.
  bot.command("id", (ctx) => ctx.reply(`Ваш chat_id: ${ctx.chat.id}`));

  // «Оплатить»: QR СБП картинкой (если загружен) + сумма и кнопки. Кнопка нужна и при наличии QR —
  // со своего же телефона QR не отсканировать.
  bot.callbackQuery(/^pay:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const chargeId = Number(ctx.match[1]);
    const client = await db.client.findUnique({ where: { telegramChatId: String(ctx.chat?.id ?? ctx.from.id) } });
    const charge = await db.charge.findUnique({ where: { id: chargeId }, include: { contract: { include: { bike: true } } } });
    if (!client || !charge || charge.contract.clientId !== client.id) return ctx.reply("Не удалось найти оплату. Напишите администратору.");
    if (charge.paidAt) return ctx.reply("Эта оплата уже отмечена ✅ Спасибо!");

    const [s, sbp, img] = await Promise.all([getBotSettings(), getSbp(), getSbpImage()]);
    // Сумма — весь просроченный долг по договору, если он есть, иначе остаток этого начисления.
    const open = await db.charge.findMany({ where: { contractId: charge.contractId, paidAt: null, dueAt: { lte: charge.dueAt } } });
    const amount = open.reduce((sum, c) => sum + c.amount - c.paid, 0) || charge.amount - charge.paid;
    const text = payText({ amount, bike: charge.contract.bike.code, instructions: s.payInstructions, hasLink: !!sbp.link });
    const buttons = PAY_BUTTONS(chargeId, sbp.link);
    // Повторно «Оплатить» в этой клавиатуре не нужно: оставляем ссылку СБП и «Уже оплатил».
    const markup = { inline_keyboard: buttons.inline_keyboard.map((row) => row.filter((b) => !("callback_data" in b) || !b.callback_data.startsWith("pay:"))) };
    if (img) await ctx.replyWithPhoto(new InputFile(img.data, "sbp-qr.png"), { caption: text, parse_mode: "HTML", reply_markup: markup });
    else await ctx.reply(text, { parse_mode: "HTML", reply_markup: markup });
    await db.botMessage.create({ data: { clientId: client.id, chargeId, kind: "reply", text, status: "SENT" } });
  });

  bot.callbackQuery(/^paid:(\d+)$/, async (ctx) => {
    const chargeId = Number(ctx.match[1]);
    const chatId = String(ctx.chat?.id ?? ctx.from.id);
    const client = await db.client.findUnique({ where: { telegramChatId: chatId } });
    const charge = await db.charge.findUnique({ where: { id: chargeId }, include: { contract: { include: { bike: true } } } });
    // Проверяем, что начисление принадлежит этому курьеру — callback_data можно подделать.
    if (!client || !charge || charge.contract.clientId !== client.id) {
      return ctx.answerCallbackQuery({ text: "Не удалось найти оплату", show_alert: true });
    }
    await ctx.answerCallbackQuery();
    if (charge.paidAt) return ctx.reply("Эта оплата уже отмечена ✅ Спасибо!");
    await db.charge.update({ where: { id: chargeId }, data: { claimedAt: new Date() } });
    await logIncoming(client.id, "Оплатил ✅");
    await ctx.reply("Спасибо! Администратор проверит поступление и отметит оплату.");
    await sendToAdmin(`💳 ${client.fullName} (${charge.contract.bike.code}) сообщил об оплате ${rub(charge.amount - charge.paid)}. Проверьте и отметьте в CRM.`);
  });

  bot.on("message:text", async (ctx) => {
    const chatId = String(ctx.chat.id);
    let client = await db.client.findUnique({ where: { telegramChatId: chatId } });
    // Написал сам, без /start, но его @username есть в CRM — подключаем.
    if (!client) {
      const username = normalizeTgUsername(ctx.from?.username);
      const byName = await findByUsername(username);
      if (byName) {
        await linkChat(byName.id, chatId, username, `по @${username}`);
        return welcome(ctx, byName.id, byName.fullName);
      }
    }
    await logIncoming(client?.id ?? null, ctx.message.text.slice(0, 1000));
    await ctx.reply("Я бот для напоминаний об оплате. Команды: /debt — мой долг и следующая оплата.");
  });

  bot.catch((err) => console.error("[bot]", err.error));
  return bot;
}
