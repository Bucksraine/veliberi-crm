import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { documentResponse } from "@/lib/contract-files";
import { documentError, readPositiveId } from "@/lib/contract-http";

export async function GET(request: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  if (!await getSession()) return documentError("Требуется вход", 401);
  const { id, fileId } = await params;
  const contractId = readPositiveId(id);
  const file = readPositiveId(fileId);
  if (!contractId || !file) return documentError("Файл не найден", 404);
  const stored = await db.contractDocumentFile.findFirst({
    where: { id: file, document: { contractId } }, select: { name: true, mime: true, content: true },
  });
  if (!stored) return documentError("Файл не найден", 404);
  const inline = new URL(request.url).searchParams.get("inline") === "1" &&
    ["application/pdf", "image/jpeg", "image/png"].includes(stored.mime);
  return documentResponse(stored, inline);
}
