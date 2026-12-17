import { Prisma } from "@prisma/client";
import { setTimeout as delay } from "node:timers/promises";
import { db } from "./db";

/** Reserve the SQLite writer before reading balances or testing whether a bike is free. */
export async function billingTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        await tx.$executeRaw`INSERT OR IGNORE INTO "Setting" ("key", "value") VALUES ('billing.write-lock', '1')`;
        return work(tx);
      }, { maxWait: 10_000, timeout: 20_000 });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) ||
        !["P1008", "P2028", "P2034"].includes(error.code) || attempt >= 2) throw error;
      await delay(50 * (attempt + 1));
    }
  }
}
