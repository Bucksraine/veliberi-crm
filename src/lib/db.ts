import { PrismaClient } from "@prisma/client";

// Один клиент на процесс: в dev Next перезагружает модули, без этого плодятся соединения.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
