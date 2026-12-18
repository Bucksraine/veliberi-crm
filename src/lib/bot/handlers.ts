import { Bot, type BotConfig, type Context } from "grammy";
import { db } from "../db";
import { getApprovedSbpLink } from "../sbp";
import { clientChatAllowed, type ActiveTelegramPolicy } from "./config";
import { classifyTelegramError } from "./delivery";
import { claimTelegramLink, verifiedTelegramClient } from "./links";
import { paymentButtons, payText } from "./messages";
import { paymentSelection, reportTelegramPayment } from "./payment-claims";
import { rentalStatusText } from "./rental-status";

export function createBot(token: string, policy: ActiveTelegramPolicy, options?: BotConfig<Context>): Bot {
  const bot = new Bot(token, { ...options, client: { timeoutSeconds: 30, ...options?.client } });
  const chatId = (ctx: Context) => String(ctx.chat?.id);

  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== "private" || ctx.chat.id !== ctx.from?.id || !clientChatAllowed(policy, chatId(ctx))) return;
    await next();
  });

  async function status(ctx: Context) {
    const client = await verifiedTelegramClient(chatId(ctx));
    if (!client) return ctx.reply("Для подключения попросите у оператора персональную ссылку и подтвердите заявку.");
    if (client.telegramBlockedAt) await db.client.updateMany({
      where: { id: client.id, telegramChatId: chatId(ctx), telegramVerifiedAt: client.telegramVerifiedAt },
      data: { telegramBlockedAt: null },
    });
    return ctx.reply(await rentalStatusText(client.id), { parse_mode: "HTML" });
  }

  bot.command("start", async (ctx) => {
    const token = ctx.match.trim();
    if (!token) return status(ctx);
    const code = await claimTelegramLink(token, chatId(ctx));
    if (!code) return ctx.reply("Ссылка недоступна. Попросите у оператора новую ссылку.");
    return ctx.reply(`Код подтверждения: ${code}. Передайте его оператору Велибери по вашему обычному каналу связи.`);
  });

  bot.command("debt", status);
  bot.command("id", (ctx) => ctx.reply(`ID вашего чата — ${chatId(ctx)}.`));

  bot.callbackQuery(/^(pay|paid):(?:(charge|debt):)?(\d{1,10})$/, async (ctx) => {
    const chargeId = Number(ctx.match[3]);
    const selector = { chargeId, kind: ctx.match[2] === "debt" ? "debt" as const : "charge" as const };
    if (ctx.match[1] === "paid") {
      const result = await reportTelegramPayment(policy, chatId(ctx), selector);
      if (result === "unavailable") return ctx.answerCallbackQuery({ text: "Начисление недоступно", show_alert: true });
      await ctx.answerCallbackQuery();
      return ctx.reply(result === "settled" ? "Оплата уже учтена в CRM."
        : result === "reported" ? "Сообщение об оплате уже передано оператору."
          : "Сообщение передано оператору. Оплата отразится после проверки поступления.");
    }

    const payment = await paymentSelection(chatId(ctx), selector);
    if (!payment) return ctx.answerCallbackQuery({ text: "Начисление недоступно", show_alert: true });
    await ctx.answerCallbackQuery();
    if (!payment.chargeId) return ctx.reply("Оплата уже учтена в CRM.");
    const link = await getApprovedSbpLink();
    const buttons = paymentButtons(payment.chargeId, selector.kind, link);
    return ctx.reply(payText(payment.amount, payment.bike, link, payment.balance), {
      parse_mode: "HTML", reply_markup: link ? buttons : { inline_keyboard: [[buttons.inline_keyboard[0][1]]] },
    });
  });
  bot.on("callback_query:data", (ctx) => ctx.answerCallbackQuery({ text: "Кнопка больше не действует" }));
  bot.on("message:text", (ctx) => ctx.reply("Используйте /debt для просмотра аренды и задолженности."));

  // Never emit Telegram errors, request paths, update payloads, or command arguments verbatim.
  bot.catch((error) => console.error("[bot] Ошибка обработки", classifyTelegramError(error.error).reason));
  return bot;
}
