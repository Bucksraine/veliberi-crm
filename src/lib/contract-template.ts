import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import { daysText, fmtDate, fmtTime } from "./dates";
import { rubInWords } from "./money";
import { formatContractNumber } from "./rental-label";

export const CONTRACT_TITLE = "Договор аренды электровелосипеда";
export const contractTemplate = {
  file: "e-bike-rental-v1.docx",
  sha256: "8066b55a8b34d0e0e58094b796148f21fe2af310d10a42cb21df94fd0b147f57",
  approval: "pending" as "pending" | "approved",
  issues: [
    "Пункт 2.2 указывает 85 000 рублей цифрами и «сто тридцать пять тысяч» прописью.",
    "Для подписания нужно согласовать формулировку срока аренды с периодической оплатой. В предпросмотре подставляется дата передачи без фиксированной даты окончания.",
    "Нужно согласовать, как отражать фактическую комплектацию, технические характеристики и реквизиты рядом с фиксированными данными оригинала.",
  ],
};

export type ContractTemplateData = {
  number: number;
  startAt: Date;
  nextPaymentAt: Date | null;
  city: string;
  requisites: string;
  fullName: string;
  passport: string;
  registrationAddress: string;
  phone: string;
  bikeCode: string;
  model: string;
  specs: string;
  frameNumber: string;
  handoverAddress: string;
  kit: string;
  price: number;
  periodDays: number;
  tariff: string;
};

const BODY = "word/document.xml";
const PARAGRAPH = /<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
const RUN_TEXT = /(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)/g;
const escapeXml = (text: string) => text.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const unescapeXml = (text: string) => text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (s) => {
  if (s.startsWith("&#")) return String.fromCodePoint(s[2] === "x" ? Number.parseInt(s.slice(3, -1), 16) : Number(s.slice(2, -1)));
  return ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" })[s] ?? s;
});

function populatedBody(source: string, f: ContractTemplateData, draft: boolean) {
  const filled = (value: string) => value.trim() || "__________";
  const stamp = (date: Date) => `${fmtDate(date)} ${fmtTime(date)} МСК`;
  // Coordinates refer to the SHA-256-pinned original. Only text nodes change.
  const slots = new Map<number, (text: string) => string>([
    [0, (s) => `${s} ${formatContractNumber(f.number)}${draft ? " · ПРЕДПРОСМОТР" : ""}`],
    [100, () => `${f.city} ${fmtDate(f.startAt)}${f.requisites ? ` · Реквизиты CRM: ${f.requisites}` : ""}`],
    [200, () => `ФИО: ${filled(f.fullName)}. Паспорт: ${filled(f.passport)}.`],
    [201, () => `Регистрация: ${filled(f.registrationAddress)}`],
    [300, () => `Тел: ${filled(f.phone)}`],
    [700, () => `Электровелосипед: ${filled(f.model)}, № ${filled(f.bikeCode)},`],
    [800, () => `номер рамы: ${filled(f.frameNumber)}${f.specs ? ` · CRM: ${f.specs}` : ""}`],
    [905, () => `Комплект CRM: ${filled(f.kit)}.`],
    [1000, () => `Время начала аренды: ${stamp(f.startAt)}.`],
    [1100, () => `Адрес передачи и возврата: ${filled(f.handoverAddress)}`],
    [1600, (s) => s.replace("4000", "4 000")],
    [1601, (s) => s.replace("8000", "8 000")],
    [1602, () => "15 000"],
  ]);
  const supplemental = new Map([[17, `Тариф CRM: ${f.tariff}, ${rubInWords(f.price)} за ${daysText(f.periodDays)}.`]]);
  if (f.nextPaymentAt) supplemental.set(13, `Оплата следующего периода: ${fmtDate(f.nextPaymentAt)}.`);
  let index = 0;
  const result = source.replace(PARAGRAPH, (paragraph) => {
    const position = index++;
    // The pinned original sets only the monthly numeric price in 2 pt.
    if (position === 16) {
      paragraph = paragraph.replace(/(<w:r>(?:(?!<\/w:r>)[\s\S])*?<w:t[^>]*>15000<\/w:t><\/w:r>)/, (run) =>
        run.replace(/(<w:sz(?:Cs)? w:val=")4(")/g, (_, before: string, after: string) => before + "24" + after));
    }
    const text = supplemental.get(position);
    if (text) {
      if (paragraph.includes("<w:r>") || paragraph.includes("<w:t")) throw new Error("Contract template supplemental slot is occupied");
      supplemental.delete(position);
      const run = '<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/></w:rPr>';
      return paragraph.replace("</w:p>", () => `${run}<w:t>${escapeXml(text)}</w:t></w:r></w:p>`);
    }
    let textIndex = 0;
    return paragraph.replace(RUN_TEXT, (run, start: string, text: string, end: string) => {
      const key = position * 100 + textIndex++;
      const slot = slots.get(key);
      if (!slot) return run;
      slots.delete(key);
      return start + escapeXml(slot(unescapeXml(text))) + end;
    });
  });
  if (slots.size || supplemental.size) throw new Error("Contract template slots do not match");
  return result;
}

export async function renderContractTemplate(fields: ContractTemplateData, draft: boolean) {
  const original = await readFile(join(process.cwd(), "src", "templates", contractTemplate.file));
  if (createHash("sha256").update(original).digest("hex") !== contractTemplate.sha256) throw new Error("Contract template checksum does not match");
  const zip = await JSZip.loadAsync(original, { checkCRC32: true });
  const document = zip.file(BODY);
  if (!document) throw new Error("Contract template has no main document");
  const xml = populatedBody(await document.async("string"), fields, draft);
  return {
    paragraphs: () => [...xml.matchAll(PARAGRAPH)].map(([paragraph]) => [...paragraph.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(?:br|tab)\b[^>]*\/>/g)]
      .map(([, text]) => text === undefined ? "\n" : unescapeXml(text)).join("").trim()).filter(Boolean),
    bytes: async () => new Uint8Array(await zip.file(BODY, xml).generateAsync({ type: "uint8array", compression: "DEFLATE" })),
  };
}
