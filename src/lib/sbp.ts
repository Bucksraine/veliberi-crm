import sharp from "sharp";
import jsQR from "jsqr";
import { db } from "./db";

// QR для оплаты по СБП. Картинку загружает администратор, ссылку из неё мы считываем сами:
// курьер открывает напоминание на том же телефоне, сканировать QR ему нечем — нужна кнопка-ссылка.
// Без "server-only": модуль используется и ботом в воркере.

const KEYS = { image: "sbp.qr", mime: "sbp.mime", link: "sbp.link" } as const;
export const SBP_MAX_BYTES = 3 * 1024 * 1024;
export const SBP_MIME = ["image/png", "image/jpeg", "image/webp"];

export type Sbp = { link: string | null; hasImage: boolean };

export async function getSbp(): Promise<Sbp> {
  const rows = await db.setting.findMany({ where: { key: { in: [KEYS.link, KEYS.mime] } } });
  return {
    link: rows.find((r) => r.key === KEYS.link)?.value || null,
    hasImage: rows.some((r) => r.key === KEYS.mime),
  };
}

export async function getSbpImage(): Promise<{ data: Buffer; mime: string } | null> {
  const rows = await db.setting.findMany({ where: { key: { in: [KEYS.image, KEYS.mime] } } });
  const img = rows.find((r) => r.key === KEYS.image)?.value;
  const mime = rows.find((r) => r.key === KEYS.mime)?.value;
  return img && mime ? { data: Buffer.from(img, "base64"), mime } : null;
}

/** Ссылка из QR. Пробуем в исходном размере, уменьшенным и инвертированным — фото QR бывают разные. */
export async function decodeQr(buf: Buffer): Promise<string | null> {
  const attempts = [
    sharp(buf).rotate(),
    sharp(buf).rotate().resize({ width: 800, withoutEnlargement: true }),
    sharp(buf).rotate().resize({ width: 800, withoutEnlargement: true }).grayscale().normalise().threshold(128),
  ];
  for (const img of attempts) {
    const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const res = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height, { inversionAttempts: "attemptBoth" });
    if (res?.data) return res.data.trim();
  }
  return null;
}

export function isValidPayLink(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/** Ссылки СБП выдаёт НСПК (qr.nspk.ru) — по ним банк открывается сразу. */
export function isNspkLink(v: string): boolean {
  try {
    const url = new URL(v);
    return url.protocol === "https:" && url.hostname === "qr.nspk.ru" && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

export async function getApprovedSbpLink(): Promise<string | null> {
  if (process.env.TELEGRAM_SBP_APPROVED !== "1") return null;
  const { link } = await getSbp();
  return link && isNspkLink(link) ? link : null;
}

export async function saveSbp(image: Buffer, mime: string, link: string | null) {
  await db.$transaction(async (tx) => {
    const set = (key: string, value: string) => tx.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
    await set(KEYS.image, image.toString("base64"));
    await set(KEYS.mime, mime);
    // Новый QR без читаемой ссылки — старую ссылку не оставляем, чтобы не вести на чужой счёт.
    if (link) await set(KEYS.link, link);
    else await tx.setting.deleteMany({ where: { key: KEYS.link } });
  });
}

export async function saveSbpLink(link: string | null) {
  if (link) await db.setting.upsert({ where: { key: KEYS.link }, update: { value: link }, create: { key: KEYS.link, value: link } });
  else await db.setting.deleteMany({ where: { key: KEYS.link } });
}

export async function removeSbp() {
  await db.setting.deleteMany({ where: { key: { in: Object.values(KEYS) } } });
}
