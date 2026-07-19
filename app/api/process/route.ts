import { createHash } from "node:crypto";
import JSZip from "jszip";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import { PDFParse } from "pdf-parse";
import * as XLSX from "xlsx";
import { excelColumns, parseDocument, parseHighwayXml, sequenceDocuments, toExcelRows } from "@/lib/invoice-rules";

export const runtime = "nodejs";
export const maxDuration = 300;

type MailFile = { name: string; data: Buffer };
type Job = { mailbox: string; authCode: string; from: string; to: string; deliveryEmail: string };

const targetSubject = (value: string | undefined) => {
  const subject = value ?? "";
  return (subject.includes("\u6ef4\u6ef4") && (subject.includes("\u53d1\u7968") || subject.includes("\u884c\u7a0b"))) || (subject.includes("\u7968\u6839") && subject.includes("\u53d1\u7968"));
};

function validJob(value: unknown): value is Job {
  if (!value || typeof value !== "object") return false;
  const job = value as Record<string, unknown>;
  return ["mailbox", "authCode", "from", "to", "deliveryEmail"].every((key) => typeof job[key] === "string" && job[key]);
}

function taskDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("日期格式不正确");
  return new Date(`${value}T00:00:00+08:00`);
}

async function extractZip(file: MailFile) {
  if (!file.name.toLowerCase().endsWith(".zip")) return [file];
  const zip = await JSZip.loadAsync(file.data);
  const files: MailFile[] = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (!entry.dir && /\.(pdf|xml)$/i.test(name)) files.push({ name: name.split(/[\\/]/).pop() ?? name, data: Buffer.from(await entry.async("uint8array")) });
  }
  return files;
}

async function pdfText(data: Buffer) {
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try { return (await parser.getText()).text; } finally { await parser.destroy(); }
}

export async function POST(request: Request) {
  let job: Job;
  try { const body = await request.json(); if (!validJob(body)) throw new Error("请完整填写任务信息"); job = body; }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "请求无效" }, { status: 400 }); }

  const client = new ImapFlow({ host: "imap.163.com", port: 993, secure: true, auth: { user: job.mailbox, pass: job.authCode }, logger: false });
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    let attachments: MailFile[] = [];
    try {
      const from = taskDate(job.from); const to = taskDate(job.to); to.setDate(to.getDate() + 1);
      const dateIds = await client.search({ since: from, before: to } as never);
      const headers = await client.fetchAll(Array.isArray(dateIds) ? dateIds : [], { envelope: true } as never) as Array<{ uid: number; envelope?: { subject?: string } }>;
      const uids = headers.filter((message) => targetSubject(message.envelope?.subject)).map((message) => message.uid);
      const messages = await client.fetchAll(uids, { source: true } as never, { uid: true } as never) as Array<{ source?: Buffer }>;
      for (const message of messages) {
        if (!message.source) continue;
        const parsed = await simpleParser(message.source);
        for (const attachment of parsed.attachments) if (/\.(pdf|zip)$/i.test(attachment.filename ?? "")) attachments.push({ name: attachment.filename!, data: attachment.content });
      }
    } finally { lock.release(); await client.logout(); }

    const expanded = (await Promise.all(attachments.map(extractZip))).flat();
    const seen = new Set<string>();
    const files = expanded.filter((file) => { const hash = createHash("sha256").update(file.data).digest("hex"); if (seen.has(hash)) return false; seen.add(hash); return true; });
    const xml = files.filter((file) => /\.xml$/i.test(file.name)).map((file) => parseHighwayXml(file.data.toString("utf8"), file.name)).filter(Boolean);
    const parsed: Array<{ document: NonNullable<ReturnType<typeof parseDocument>> & { _inputId: number }; data: Buffer }> = [];
    for (const file of files.filter((item) => /\.pdf$/i.test(item.name))) {
      const fingerprint = file.name.match(/[a-f0-9]{16,}/i)?.[0];
      const xmlDocument = fingerprint && xml.find((item) => item?.originalName.includes(fingerprint));
      const document = xmlDocument ? { ...xmlDocument, originalName: file.name } : parseDocument(await pdfText(file.data), file.name);
      if (document) parsed.push({ document: { ...document, _inputId: parsed.length }, data: file.data });
    }
    const rows = sequenceDocuments(parsed.map((item) => item.document));
    if (!rows.length) return Response.json({ error: "未找到可识别的滴滴或高速费票据。" }, { status: 422 });

    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet(toExcelRows(rows), { header: [...excelColumns] });
    sheet["!cols"] = [8, 12, 15, 14, 14, 12, 20, 12, 38].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(book, sheet, "发票汇总");
    const zip = new JSZip();
    for (const row of rows) { const data = parsed[(row as typeof row & { _inputId: number })._inputId]?.data; if (data) zip.file(row.renamedFile, data); }
    const transport = nodemailer.createTransport({ host: "smtp.163.com", port: 465, secure: true, auth: { user: job.mailbox, pass: job.authCode } });
    await transport.sendMail({ from: job.mailbox, to: job.deliveryEmail, subject: "发票整理结果", text: "附件为本次整理后的发票汇总表及重命名 PDF。", attachments: [{ filename: "发票汇总.xlsx", content: XLSX.write(book, { type: "buffer", bookType: "xlsx" }) }, { filename: "已重命名PDF.zip", content: await zip.generateAsync({ type: "nodebuffer" }) }] });
    return Response.json({ ok: true, records: rows.map((row) => ({ sequence: row.sequence, kind: row.kind, date: row.tripDate, amount: row.grossAmount, filename: row.renamedFile })) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "处理失败，请检查邮箱授权码和日期范围。" }, { status: 500 });
  }
}
