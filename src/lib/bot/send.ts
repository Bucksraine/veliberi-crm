import { db } from "../db";

// Эти вызовы принадлежат демонстрационным функциям кабинета и GPS.
export async function sendToClient(opts: {
  clientId: number;
  kind: string;
  text: string;
  now?: Date;
}) {
  return db.botMessage.create({
    data: { clientId: opts.clientId, kind: opts.kind, text: opts.text, status: "SIMULATED", createdAt: opts.now ?? new Date() },
  });
}

export async function sendToAdmin(text: string, now = new Date()) {
  return db.botMessage.create({ data: { kind: "admin", text, status: "SIMULATED", createdAt: now } });
}
