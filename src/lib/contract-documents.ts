import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { DomainError } from "./billing";
import { sqliteWrite } from "./sqlite-write";
import { DOCX_MIME, sha256Bytes, type DocumentFileInput } from "./contract-files";
import { contractTemplate, renderContractTemplate, type ContractTemplateData } from "./contract-template";
import { formatContractNumber } from "./rental-label";

type Store = Pick<Prisma.TransactionClient, "contract" | "setting">;
type Actor = { uid: number; name: string };
const include = {
  client: true, rentalImport: true, tariff: true, bike: { include: { bikeModel: true, point: true } },
  charges: { where: { kind: "RENT" }, orderBy: { periodStart: "asc" }, take: 1, select: { periodEnd: true } },
} as const;
export type DocumentContract = Prisma.ContractGetPayload<{ include: typeof include }>;

export async function contractDocumentData(contractId: number, store: Store = db) {
  const [contract, settings] = await Promise.all([
    store.contract.findUnique({ where: { id: contractId }, include }),
    store.setting.findMany({ where: { key: { in: ["company.city", "company.requisites"] } } }),
  ]);
  if (!contract) return null;
  const { client, bike, tariff } = contract;
  const model = bike.bikeModel;
  const fields: ContractTemplateData = {
    number: contract.number,
    startAt: contract.startAt,
    nextPaymentAt: contract.charges[0]?.periodEnd ?? null,
    city: settings.find((s) => s.key === "company.city")?.value || "г. Москва",
    requisites: settings.find((s) => s.key === "company.requisites")?.value || "",
    fullName: client.fullName,
    passport: client.passport,
    registrationAddress: client.registrationAddress,
    phone: client.phone,
    bikeCode: bike.code,
    model: model?.name || bike.model,
    specs: model ? `${model.motorW} Вт, нагрузка до ${model.maxLoadKg} кг, АКБ ${model.battery}` : "",
    frameNumber: contract.documentFrameNumber,
    handoverAddress: contract.documentHandoverAddress || bike.point?.address || "",
    kit: contract.kit,
    price: contract.price,
    periodDays: contract.periodDays,
    tariff: tariff.name,
  };
  return { contract, fields };
}

export function contractDocxName(fields: ContractTemplateData, draft = false) {
  const [surname, ...names] = fields.fullName.trim().split(/\s+/);
  const initials = names.slice(0, 2).map((part) => Array.from(part)[0]).join(".");
  const person = [surname, initials].filter(Boolean).join(" ").replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "_");
  return `${draft ? "ПРЕДПРОСМОТР — " : ""}ВЕЛИБЕРИ — Договор № ${formatContractNumber(fields.number)} — ${person}.docx`;
}

async function appendVersion(tx: Prisma.TransactionClient, contractId: number, kind: "GENERATED" | "SIGNED",
  actor: Actor, files: DocumentFileInput[], templateHash?: string) {
  const last = await tx.contractDocument.findFirst({ where: { contractId, kind }, orderBy: { version: "desc" }, select: { version: true } });
  return tx.contractDocument.create({ data: {
    contractId, kind, version: (last?.version ?? 0) + 1, templateHash, actorId: actor.uid, actorName: actor.name,
    files: { create: files.map((file, index) => ({ ...file, position: index + 1, sha256: sha256Bytes(file.content) })) },
  }, select: { id: true, version: true } });
}

export async function archiveSignedContract(contractId: number, actor: Actor, files: DocumentFileInput[]) {
  return sqliteWrite(async (tx) => {
    const contract = await tx.contract.findUnique({ where: { id: contractId }, select: { id: true } });
    if (!contract) return null;
    return appendVersion(tx, contractId, "SIGNED", actor, files);
  });
}

// The runtime route uses only the reviewed catalog entry. An environment flag cannot approve a template.
export async function issueContractDocument(contractId: number, actor: Actor,
  template: Pick<typeof contractTemplate, "approval" | "sha256"> = contractTemplate) {
  if (template.approval !== "approved" || template.sha256 !== contractTemplate.sha256) {
    throw new DomainError("Выпуск заблокирован до утверждения редакции договора");
  }
  return sqliteWrite(async (tx) => {
    const data = await contractDocumentData(contractId, tx);
    if (!data || data.contract.rentalImport) return null;
    const { fields } = data;
    if (![fields.fullName, fields.passport, fields.registrationAddress, fields.phone, fields.frameNumber,
      fields.handoverAddress, fields.requisites, fields.kit].every((field) => field.trim())) {
      throw new DomainError("Заполните данные арендатора, велосипеда, передачи и реквизиты");
    }
    const content = await (await renderContractTemplate(fields, false)).bytes();
    return appendVersion(tx, contractId, "GENERATED", actor, [{ name: contractDocxName(fields), mime: DOCX_MIME, content }], template.sha256);
  });
}

export function documentStatus(kinds: string[]) {
  if (kinds.includes("SIGNED")) return "Подписанный экземпляр загружен";
  return kinds.includes("GENERATED") ? "Ожидает подписания" : "Не сформирован";
}
