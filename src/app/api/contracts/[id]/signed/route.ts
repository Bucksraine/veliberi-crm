import { getSession } from "@/lib/auth";
import { DomainError } from "@/lib/billing";
import { db } from "@/lib/db";
import { archiveSignedContract } from "@/lib/contract-documents";
import { readSignedUpload } from "@/lib/contract-files";
import { checkDocumentOrigin, documentError, readPositiveId } from "@/lib/contract-http";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const operator = await getSession();
  if (!operator) return documentError("Требуется вход", 401);
  if (!checkDocumentOrigin(request)) return documentError("Запрос отклонён", 403);
  const id = readPositiveId((await params).id);
  if (!id || !await db.contract.findUnique({ where: { id }, select: { id: true } })) return documentError("Договор не найден", 404);
  try {
    const files = await readSignedUpload(request);
    const version = await archiveSignedContract(id, operator, files);
    return version ? Response.json(version, { status: 201 }) : documentError("Договор не найден", 404);
  } catch (error) {
    if (error instanceof DomainError) return documentError(error.message, 400);
    return documentError("Не удалось загрузить документ", 500);
  }
}
