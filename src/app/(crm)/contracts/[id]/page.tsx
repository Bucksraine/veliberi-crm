import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDate, fmtTime } from "@/lib/dates";
import { rub } from "@/lib/money";
import { rentalNumber } from "@/lib/rental-label";
import { contractDocumentData, documentStatus } from "@/lib/contract-documents";
import { readPositiveId } from "@/lib/contract-http";
import { CONTRACT_TITLE, contractTemplate, renderContractTemplate } from "@/lib/contract-template";
import { DocumentActions } from "./DocumentActions";
import { ContractPenalties } from "./ContractPenalties";

export const metadata: Metadata = { title: CONTRACT_TITLE };

export default async function ContractPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ preview?: string }>;
}) {
  await requireSession();
  const id = readPositiveId((await params).id);
  if (!id) notFound();
  const [data, versions, query] = await Promise.all([
    contractDocumentData(id),
    db.contractDocument.findMany({
      where: { contractId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, kind: true, version: true, actorName: true, createdAt: true,
        files: { orderBy: { position: "asc" }, select: { id: true, name: true, mime: true } } },
    }),
    searchParams,
  ]);
  if (!data) notFound();
  const { contract, fields } = data;
  const isPaper = !!contract.rentalImport;
  const preview = !isPaper && query.preview === "1" ? (await renderContractTemplate(fields, true)).paragraphs() : null;
  const href = "/contracts/" + id;
  const api = "/api" + href;
  const status = documentStatus(versions.map((v) => v.kind));
  const blocked = contractTemplate.approval !== "approved";

  return (
    <main className="main">
      <Link href="/contracts" className="link" style={{ alignSelf: "start", display: "inline-flex", gap: 6 }}><ArrowLeft size={16} aria-hidden /> Договоры</Link>
      <div className="page-head">
        <div className="titles">
          <h1 className="h1">{contract.rentalImport && !contract.rentalImport.sourceNumber ? "Договор без номера" : "Договор " + rentalNumber(contract)}</h1>
          <div className="sub">{CONTRACT_TITLE}</div>
        </div>
        <span className={status === "Не сформирован" ? "status grey" : status === "Ожидает подписания" ? "status soon" : "status ok"}>{status}</span>
      </div>

      <section className="card pad facts">
        <div className="f"><span>Арендатор</span><Link className="link" href={"/clients/" + contract.clientId}>{fields.fullName}</Link></div>
        <div className="f"><span>Велосипед</span><Link className="link" href={"/bikes/" + fields.bikeCode}>{fields.bikeCode}</Link></div>
        <div className="f"><span>Тариф</span><b>{fields.tariff} · {rub(fields.price)}</b></div>
        {isPaper && <div className="f"><span>Источник</span><b>Бумажный договор</b></div>}
      </section>

      {!isPaper && <>
        <section className="card pad-lg" style={{ display: "grid", gap: 12 }}>
          <h2 className="h2">Документ DOCX</h2>
          {blocked && <div className="alert" role="note">Выпуск заблокирован до утверждения редакции договора. Доступен тестовый предпросмотр.</div>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <Link href={href + "?preview=1"} className="btn btn-light">Предпросмотр договора</Link>
            {preview && <a className="btn btn-light" href={api + "/docx?preview=1"}><Download size={16} aria-hidden /> Скачать черновик DOCX</a>}
          </div>
          <form action={saveDocumentDetails.bind(null, id)} style={{ display: "grid", gap: 12 }}>
            <div className="field"><label htmlFor="registrationAddress">Адрес регистрации арендатора</label><input id="registrationAddress" name="registrationAddress" className="input" defaultValue={fields.registrationAddress} maxLength={250} /></div>
            <div className="grid-2">
              <div className="field"><label htmlFor="frameNumber">Номер рамы</label><input id="frameNumber" name="frameNumber" className="input" defaultValue={fields.frameNumber} maxLength={100} /></div>
              <div className="field"><label htmlFor="handoverAddress">Место передачи и возврата</label><input id="handoverAddress" name="handoverAddress" className="input" defaultValue={fields.handoverAddress} maxLength={250} /></div>
            </div>
            <button className="btn btn-light" style={{ justifySelf: "start" }}>Сохранить данные документа</button>
          </form>
        </section>
        {preview && <article className="doc" aria-label="Предпросмотр договора" style={{ whiteSpace: "pre-line" }}>
          {preview.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        </article>}
      </>}

      <DocumentActions contractId={id} versions={versions.filter((v) => v.kind === "GENERATED").length} canGenerate={!isPaper && !blocked} />
      <ContractPenalties id={id} active={contract.status === "ACTIVE"} client={fields.fullName} />

      {versions.length > 0 && <section className="card pad-lg" aria-label="История документов">
        <h2 className="h2">История документов</h2>
        {versions.map((version) => <div key={version.id} className="rule">
          <div className="t">
            <b>{version.kind === "SIGNED" ? "Подписанный экземпляр" : "Сформированный DOCX"} · версия {version.version}</b>
            <span>{fmtDate(version.createdAt)} · {fmtTime(version.createdAt)} МСК · {version.actorName}</span>
            {version.files.map((file) => {
              const url = api + "/files/" + file.id;
              return <div key={file.id} style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <a className="link" href={url}>Скачать {file.name}</a>
                {version.kind === "SIGNED" && <a className="link" href={url + "?inline=1"} target="_blank" rel="noreferrer">Просмотреть</a>}
              </div>;
            })}
          </div>
        </div>)}
      </section>}
    </main>
  );
}

import { revalidatePath } from "next/cache";
import { sqliteWrite } from "@/lib/sqlite-write";

async function saveDocumentDetails(contractId: number, form: FormData) {
  "use server";
  await requireSession();
  const read = (key: string, limit: number) => {
    const value = form.get(key);
    return typeof value === "string" && value.trim().length <= limit ? value.trim() : null;
  };
  const registrationAddress = read("registrationAddress", 250);
  const documentFrameNumber = read("frameNumber", 100);
  const documentHandoverAddress = read("handoverAddress", 250);
  if (registrationAddress === null || documentFrameNumber === null || documentHandoverAddress === null) return;
  await sqliteWrite(async (tx) => {
    const contract = await tx.contract.findUnique({ where: { id: contractId },
      select: { clientId: true, rentalImport: { select: { contractId: true } } } });
    if (!contract || contract.rentalImport) return;
    await tx.client.update({ where: { id: contract.clientId }, data: { registrationAddress } });
    await tx.contract.update({ where: { id: contractId }, data: { documentFrameNumber, documentHandoverAddress } });
  });
  revalidatePath("/contracts/" + contractId);
}
