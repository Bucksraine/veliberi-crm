import "server-only";
import { AlignmentType, BorderStyle, Document, ImageRun, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import QRCode from "qrcode";
import { contractParagraphs, type ContractFields } from "./contractText";

const FONT = "PT Serif";
const SIZE = 24; // 12 pt (docx меряет в полупунктах)
const NONE = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };

function run(text: string, opts: { bold?: boolean; size?: number } = {}) {
  return new TextRun({ text, font: FONT, size: opts.size ?? SIZE, bold: opts.bold });
}

/** Договор аренды в DOCX: текст как в предпросмотре + QR-код для подключения к Telegram-боту. */
export async function buildContractDocx(f: ContractFields, botUrl: string): Promise<Buffer> {
  const qr = await QRCode.toBuffer(botUrl, { type: "png", margin: 1, width: 360, errorCorrectionLevel: "M" });

  const twoCols = (left: string, right: string, opts: { spacingBefore?: number } = {}) =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          children: [
            new TableCell({ borders: NO_BORDERS, children: [new Paragraph({ spacing: { before: opts.spacingBefore }, children: [run(left)] })] }),
            new TableCell({ borders: NO_BORDERS, children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: opts.spacingBefore }, children: [run(right)] })] }),
          ],
        }),
      ],
    });

  const body = contractParagraphs(f).map(
    (parts) =>
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: { after: 160, line: 320 },
        children: parts.map((p) => (typeof p === "string" ? run(p) : run(p.v, { bold: true }))),
      }),
  );

  const doc = new Document({
    creator: "Велибери CRM",
    title: `Договор аренды № ${f.number}`,
    styles: { default: { document: { run: { font: FONT, size: SIZE } } } },
    sections: [
      {
        properties: { page: { margin: { top: 1134, bottom: 1134, left: 1418, right: 850 } } },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [run(`ДОГОВОР № ${f.number}`, { bold: true, size: 28 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 360 }, children: [run("аренды электровелосипеда")] }),
          twoCols(f.city, f.date),
          new Paragraph({ spacing: { after: 240 }, children: [] }),
          ...body,
          twoCols("Арендодатель ____________", "Арендатор ____________", { spacingBefore: 600 }),
          new Paragraph({ spacing: { before: 720, after: 120 }, children: [run("Напоминания об оплате в Telegram", { bold: true, size: 22 })] }),
          new Paragraph({
            spacing: { after: 120 },
            children: [run("QR-код открывает бота Велибери. Попросите у оператора персональную ссылку и подтвердите подключение кодом из личного чата.", { size: 20 })],
          }),
          new Paragraph({ children: [new ImageRun({ type: "png", data: qr, transformation: { width: 120, height: 120 } })] }),
          new Paragraph({ children: [run(botUrl, { size: 18 })] }),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}
