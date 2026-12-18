import { getSession } from "@/lib/auth";
import { getCourierId } from "@/lib/courier";
import { db } from "@/lib/db";
import { DomainError } from "@/lib/billing";
import { contractDocumentData, contractDocxName, issueContractDocument } from "@/lib/contract-documents";
import { DOCX_MIME, documentResponse } from "@/lib/contract-files";
import { renderContractTemplate } from "@/lib/contract-template";
import { checkDocumentOrigin, documentError, readPositiveId } from "@/lib/contract-http";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const operator = await getSession();
  const courierId = operator ? null : await getCourierId();
  if (!operator && !courierId) return documentError("Требуется вход", 401);
  const id = readPositiveId((await params).id);
  const contract = id && await db.contract.findFirst({ where: { id, ...(courierId ? { clientId: courierId } : {}) },
    select: { id: true, rentalImport: { select: { contractId: true } } } });
  if (!contract || contract.rentalImport) return documentError("Договор DOCX не найден", 404);
  if (new URL(request.url).searchParams.get("preview") === "1") {
    if (!operator) return documentError("Договор DOCX не найден", 404);
    const data = await contractDocumentData(contract.id);
    if (!data) return documentError("Договор не найден", 404);
    const content = await (await renderContractTemplate(data.fields, true)).bytes();
    return documentResponse({ name: contractDocxName(data.fields, true), mime: DOCX_MIME, content });
  }
  const file = await db.contractDocumentFile.findFirst({
    where: { document: { contractId: contract.id, kind: "GENERATED" } }, orderBy: { document: { version: "desc" } },
    select: { name: true, mime: true, content: true },
  });
  return file ? documentResponse(file) : documentError("Договор ещё не сформирован", 404);
}

export async function POST(request: Request, { params }: Params) {
  const operator = await getSession();
  if (!operator) return documentError("Требуется вход", 401);
  if (!checkDocumentOrigin(request)) return documentError("Запрос отклонён", 403);
  const id = readPositiveId((await params).id);
  if (!id) return documentError("Договор не найден", 404);
  try {
    const version = await issueContractDocument(id, operator);
    return version ? Response.json(version, { status: 201 }) : documentError("Договор не найден", 404);
  } catch (error) {
    if (error instanceof DomainError) return documentError(error.message, 409);
    return documentError("Не удалось сформировать договор", 500);
  }
}
