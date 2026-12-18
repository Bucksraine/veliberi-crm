import type { Prisma } from "@prisma/client";

export async function nextContractNumber(store: Pick<Prisma.TransactionClient, "contract" | "rentalImport">) {
  const latest = await store.contract.findFirst({ where: { number: { gt: 0 } }, orderBy: { number: "desc" }, select: { number: true } });
  const paper = await store.rentalImport.findMany({ where: { sourceNumberKey: { not: null } }, select: { sourceNumberKey: true } });
  const reserved = new Set(paper.map((item) => item.sourceNumberKey?.match(/^(?:№\s*)?0*([1-9]\d*)$/)?.[1]).filter(Boolean));
  let number = (latest?.number ?? 0) + 1;
  while (reserved.has(String(number))) number++;
  return number;
}
