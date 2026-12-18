import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { db } from "../src/lib/db";
import { importRental, issueBike } from "../src/lib/billing";
import { archiveSignedContract, contractDocumentData, contractDocxName, documentStatus, issueContractDocument } from "../src/lib/contract-documents";
import { validateSignedFiles } from "../src/lib/contract-files";
import { contractTemplate, renderContractTemplate } from "../src/lib/contract-template";
import { databaseCommand, isolatedEnvironment } from "./local-runtime";

const directory = mkdtempSync(join(tmpdir(), "veliberi-documents-"));
const env = isolatedEnvironment(join(directory, "documents.db"));
const operator = { uid: 7, name: "Тестовый оператор" };
const startAt = new Date("2026-12-18T10:25:00Z");
let tariffId: number;
let fixture = 0;
let imported: Awaited<ReturnType<typeof importRental>>;
let newContract: Awaited<ReturnType<typeof issueBike>>;

before(async () => {
  Object.assign(process.env, env);
  databaseCommand(env, "migrate");
  tariffId = (await db.tariff.create({
    data: { code: "week", name: "Неделя", price: 4000, periodDays: 7, unitText: "в неделю" },
  })).id;
  await db.setting.create({ data: { key: "company.requisites", value: "Синтетические реквизиты & данные" } });
});

after(async () => {
  await db.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

async function person() {
  const index = ++fixture;
  const bike = await db.bike.create({ data: { code: "VB-94" + index, model: "Тестовая модель", lat: 55, lng: 37 } });
  return { bikeId: bike.id, tariffId, fullName: "Синтетический Иван Иванович", passport: "00 00 00010" + index,
    phone: "+7 000 000-00-01", telegramUsername: null, by: operator.name, actorId: operator.uid };
}

async function samplePdf() {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  return new File([new Uint8Array(await pdf.save())], "signed.pdf", { type: "application/pdf" });
}

test("бумажный номер сохранён, параллельная выдача не занимает зарезервированный номер", async () => {
  imported = await importRental({
    ...await person(), sourceNumber: "000002", startAt, nextChargeAt: new Date("2026-12-25T00:00:00+03:00"),
    price: 4000, periodDays: 7, openingDebt: 0, openingDueAt: null, paidFrom: null, paidThrough: null,
  }, startAt);
  const issueInputs = await Promise.all([person(), person()]);
  const issue = await Promise.all(issueInputs.map((input) => issueBike({
    ...input, registrationAddress: "Город Тестовый, дом 1", paidNow: false, method: "cash",
  }, startAt)));
  assert.deepEqual(issue.map((item) => item.number).sort((a, b) => a - b), [1, 3]);
  assert.equal((await db.rentalImport.findUniqueOrThrow({ where: { contractId: imported.contractId } })).sourceNumber, "000002");
  newContract = issue.find((item) => item.number === 1)!;
  await db.contract.update({ where: { id: newContract.contractId }, data: {
    documentFrameNumber: "FRAME-TEST-1", documentHandoverAddress: "Условная точка",
  } });
});

test("оригинальная упаковка, договорные условия, значения CRM и блокировка выпуска", async () => {
  const { fields } = (await contractDocumentData(newContract.contractId))!;
  const rendered = await renderContractTemplate(fields, true);
  const draft = await JSZip.loadAsync(await rendered.bytes());
  const source = await JSZip.loadAsync(readFileSync(join("src", "templates", contractTemplate.file)));
  assert.deepEqual(Object.keys(draft.files).sort(), Object.keys(source.files).sort());
  for (const [file, entry] of Object.entries(source.files)) {
    if (!entry.dir && file !== "word/document.xml") {
      assert.deepEqual(await draft.file(file)!.async("uint8array"), await entry.async("uint8array"), file);
    }
  }
  const paragraphs = rendered.paragraphs().join("\n");
  for (const text of [
    "000001", "ПРЕДПРОСМОТР", "Город Тестовый", fields.passport, fields.phone, "FRAME-TEST-1", "Условная точка", "Тестовая модель",
    "18.12.2026 13:25 МСК", "Оплата следующего периода: 25.12.2026", "Синтетические реквизиты & данные",
    "сто тридцать пять тысяч", "4 000 (четыре тысячи рублей) за 1 неделю", "8 000 (восемь тысяч рублей) за 2 недели",
    "15 000 (пятнадцать тысяч рублей) за 1 месяц", "несвоевременный возврат",
  ]) assert.ok(paragraphs.includes(text), text);
  assert.doesNotMatch(paragraphs, /на месяц до|сентября\s*2026/);
  assert.match(contractDocxName(fields), /^ВЕЛИБЕРИ — Договор № 000001 — Синтетический И\.И\.docx$/);
  const xml = await draft.file("word/document.xml")!.async("text");
  assert.doesNotMatch(xml, /t\.me\//);
  assert.match(xml, /<w:sz w:val="24"\/><w:szCs w:val="24"\/><\/w:rPr><w:t>15 000<\/w:t>/);
  await assert.rejects(issueContractDocument(newContract.contractId, operator), /Выпуск заблокирован/);
  assert.equal(await db.contractDocument.count(), 0);
});

test("после выпуска допущенной в тесте версии изменение данных создаёт новую версию, не меняя сохранённые байты", async () => {
  const approvedForIsolatedTest = { approval: "approved", sha256: contractTemplate.sha256 } as const;
  const id = newContract.contractId;
  const first = await issueContractDocument(id, operator, approvedForIsolatedTest);
  assert.equal(first?.version, 1);
  const original = await db.contractDocumentFile.findFirstOrThrow({ where: { documentId: first!.id } });
  await db.client.update({ where: { id: newContract.clientId }, data: { fullName: "Обновлённый Тестовый Клиент" } });
  await db.tariff.update({ where: { id: tariffId }, data: { price: 6999 } });
  const second = await issueContractDocument(id, { ...operator, uid: 8 }, approvedForIsolatedTest);
  assert.equal(second?.version, 2);
  assert.deepEqual((await db.contractDocumentFile.findUniqueOrThrow({ where: { id: original.id } })).content, original.content);
  const newer = await db.contractDocumentFile.findFirstOrThrow({ where: { documentId: second!.id } });
  assert.notEqual(newer.sha256, original.sha256);
  assert.match(newer.name, /Обновлённый Т\.К\./);
  assert.equal((await contractDocumentData(id))!.fields.price, 4000);
  await assert.rejects(db.contractDocumentFile.update({ where: { id: original.id }, data: { name: "replacement" } }));
  assert.equal(documentStatus(["GENERATED"]), "Ожидает подписания");
});

test("PDF, JPEG и PNG валидируются, для старой аренды сохраняется история без финансовых записей", async () => {
  const id = imported.contractId;
  const validPdf = await samplePdf();
  const pdf = await validateSignedFiles([validPdf]);
  const image = sharp({ create: { width: 20, height: 30, channels: 3, background: "white" } });
  const photoBytes = await Promise.all([image.clone().png().toBuffer(), image.clone().jpeg().toBuffer()]);
  const photoFiles = [new File([new Uint8Array(photoBytes[0])], "a.png"), new File([new Uint8Array(photoBytes[1])], "b.jpeg")];
  const photos = await validateSignedFiles(photoFiles);
  await assert.rejects(validateSignedFiles([new File(["not a PDF"], "bad.pdf")]), /корректный PDF/);
  await assert.rejects(validateSignedFiles([new File([new Uint8Array(photoBytes[0])], "bad.jpg")]), /прочитать/);
  await assert.rejects(validateSignedFiles([fileWithOversize()]), /12 МБ/);
  await assert.rejects(validateSignedFiles([validPdf, ...photoFiles]), /один PDF/);
  assert.equal((await archiveSignedContract(id, operator, pdf))?.version, 1);
  assert.equal((await archiveSignedContract(id, { uid: 9, name: "Второй оператор" }, photos))?.version, 2);
  const saved = await db.contractDocument.findMany({ where: { contractId: id }, orderBy: { version: "asc" }, include: { files: true } });
  assert.deepEqual(saved.map((version) => [version.actorId, version.files.length]), [[7, 1], [9, 2]]);
  assert.equal(documentStatus(saved.map((doc) => doc.kind)), "Подписанный экземпляр загружен");
  assert.equal(await db.charge.count({ where: { contractId: id } }), 0);
  assert.equal(await db.payment.count({ where: { contractId: id } }), 0);
  assert.equal(await db.paymentOperation.count({ where: { contractId: id } }), 0);
});

function fileWithOversize() {
  return new File([new Uint8Array(12 * 1024 * 1024 + 1)], "oversize.pdf");
}

test("подписанные страницы и обе версии DOCX переживают перезапуск, резервирование и восстановление", async () => {
  const original = await db.contractDocumentFile.findMany({ orderBy: { id: "asc" } });
  await db.$disconnect();
  assert.equal(await db.contractDocumentFile.count(), original.length);
  const backup = join(directory, "snapshot.db");
  const restored = join(directory, "restored.db");
  databaseCommand(env, "backup", [backup]);
  databaseCommand(env, "restore", [backup, restored]);
  const copy = new PrismaClient({ datasourceUrl: isolatedEnvironment(restored).DATABASE_URL });
  try {
    assert.equal(original.length, 5);
    assert.deepEqual(await copy.contractDocumentFile.findMany({ orderBy: { id: "asc" } }), original);
  } finally { await copy.$disconnect(); }
});
