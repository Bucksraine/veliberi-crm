import { createHash } from "node:crypto";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import sharp from "sharp";
import { DomainError } from "./billing";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MB = 1024 * 1024;
const MAX_PDF = 12 * MB;
const MAX_IMAGE = 4 * MB;
const MAX_TOTAL = 16 * MB;
const MAX_PAGES = 8;
const ACTIVE_PDF = new Set(["/AA", "/OpenAction", "/JavaScript", "/JS", "/Launch", "/EmbeddedFiles", "/EF", "/RichMedia", "/XFA", "/SubmitForm", "/ImportData", "/AcroForm", "/Annots", "/URI", "/GoToR"]);

export type DocumentFileInput = { name: string; mime: string; content: Uint8Array<ArrayBuffer> };
export const sha256Bytes = (content: Uint8Array) => createHash("sha256").update(content).digest("hex");

export function disposition(name: string, inline = false) {
  const encoded = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encoded}`;
}

export function documentResponse(file: DocumentFileInput, inline = false) {
  return new Response(file.content, { headers: {
    "Content-Type": file.mime,
    "Content-Disposition": disposition(file.name, inline),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
  } });
}

async function validatePdf(content: Uint8Array<ArrayBuffer>) {
  const bytes = Buffer.from(content);
  if (!/^%PDF-(?:1\.[0-7]|2\.0)$/.test(bytes.subarray(0, 8).toString("ascii"))
      || !/%%EOF\s*$/.test(bytes.subarray(-128).toString("ascii"))) throw new Error("PDF signature");
  const parsed = await PDFDocument.load(content, { throwOnInvalidObject: true, updateMetadata: false });
  if (parsed.getPageCount() < 1 || parsed.getPageCount() > 40) throw new Error("PDF pages");
  const scan = (object: unknown) => {
    if (object instanceof PDFRawStream) object = object.dict;
    if (object instanceof PDFDict) {
      for (const [key, value] of object.entries()) {
        scan(key);
        scan(value);
      }
    } else if (object instanceof PDFArray) {
      for (const value of object.asArray()) scan(value);
    } else if (object instanceof PDFName && ACTIVE_PDF.has(`/${object.decodeText()}`.replace(/^\/\//, "/"))) {
      throw new Error("Active PDF");
    }
  };
  for (const [, object] of parsed.context.enumerateIndirectObjects()) scan(object);
}

export async function validateSignedFiles(files: File[]): Promise<DocumentFileInput[]> {
  if (!files.length || files.length > MAX_PAGES || files.some((f) => !f.size) ||
      files.reduce((total, f) => total + f.size, 0) > MAX_TOTAL) {
    throw new DomainError("Загрузите один PDF или до 8 фотографий общим объёмом до 16 МБ");
  }
  const validated: DocumentFileInput[] = [];
  for (const [index, file] of files.entries()) {
    const extension = file.name.split(".").at(-1)?.toLowerCase();
    const original = new Uint8Array(await file.arrayBuffer());
    if (extension === "pdf") {
      if (files.length !== 1 || file.size > MAX_PDF) throw new DomainError("Можно загрузить один PDF объёмом до 12 МБ");
      try { await validatePdf(original); } catch { throw new DomainError("Нужен корректный PDF без активного содержимого"); }
      validated.push({ name: "Подписанный договор.pdf", mime: "application/pdf", content: original });
      continue;
    }
    if (!["jpg", "jpeg", "png"].includes(extension ?? "") || file.size > MAX_IMAGE) {
      throw new DomainError("Фотографии должны быть JPG или PNG объёмом до 4 МБ каждая");
    }
    try {
      const image = sharp(original, { limitInputPixels: 24_000_000, failOn: "warning" });
      const { format, pages } = await image.metadata();
      const png = extension === "png";
      if (format !== (png ? "png" : "jpeg") || (pages ?? 1) !== 1) throw new Error("Image format");
      const upright = image.autoOrient();
      const content = new Uint8Array(await (png ? upright.png() : upright.jpeg({ quality: 94 })).toBuffer());
      if (content.byteLength > MAX_IMAGE) throw new Error("Image size");
      validated.push({ name: `Страница ${index + 1}.${png ? "png" : "jpg"}`, mime: png ? "image/png" : "image/jpeg", content });
    } catch { throw new DomainError("Не удалось прочитать фотографию JPG или PNG"); }
  }
  if (validated.reduce((total, file) => total + file.content.byteLength, 0) > MAX_TOTAL) throw new DomainError("После обработки файлы превышают 16 МБ");
  return validated;
}

export async function readSignedUpload(request: Request) {
  const limit = MAX_TOTAL + 64 * 1024;
  const type = request.headers.get("content-type");
  if (!type?.startsWith("multipart/form-data;") || !request.body) throw new DomainError("Выберите файлы договора");
  if (Number(request.headers.get("content-length")) > limit) throw new DomainError("Превышен размер загрузки");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit || chunks.length > 65536) {
        void reader.cancel().catch(() => undefined);
        throw new DomainError("Превышен размер загрузки");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(Buffer.concat(chunks, length)), { headers: { "content-type": type } }).formData();
  } catch { throw new DomainError("Некорректная форма загрузки"); }
  const files = form.getAll("files");
  if (!files.every((file) => file instanceof File)) throw new DomainError("Выберите файлы договора");
  return validateSignedFiles(files);
}
