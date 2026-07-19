/** Downloads only matching 163 mail attachments; credentials remain runtime-only. */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });

// Unicode escapes avoid Windows console code-page differences when matching
// Chinese mail subjects received from 163.
const matchesTargetSubject = (value: string | undefined) => {
  const subject = value ?? "";
  const isDidi = subject.includes("\u6ef4\u6ef4") && (subject.includes("\u53d1\u7968") || subject.includes("\u884c\u7a0b"));
  const isHighway = subject.includes("\u7968\u6839") && subject.includes("\u53d1\u7968");
  return isDidi || isHighway;
};

const subjects = ["滴滴出行电子发票及行程报销单", "【票根】人工收费车道电子发票"];
const required = (name: string) => { const value = process.env[name]; if (!value) throw new Error(`缺少环境变量 ${name}`); return value; };
const parseDate = (value: string) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("日期必须是 YYYY-MM-DD"); return new Date(`${value}T00:00:00+08:00`); };

async function main() {
  const from = parseDate(required("INVOICE_DATE_FROM")); const to = parseDate(required("INVOICE_DATE_TO")); to.setDate(to.getDate() + 1);
  const destination = resolve(process.env.INVOICE_INPUT_DIR ?? "inputs"); await mkdir(destination, { recursive: true });
  const client = new ImapFlow({ host: process.env.IMAP_HOST ?? "imap.163.com", port: 993, secure: true, auth: { user: process.env.IMAP_USER ?? "gpt_test01@163.com", pass: required("IMAP_AUTH_CODE") }, logger: false });
  await client.connect(); const lock = await client.getMailboxLock("INBOX"); let downloads = 0;
  try {
    // 163 cannot reliably search UTF-8 subject text server-side. Fetch headers in
    // the requested date range, filter subjects locally, then read attachments only
    // for matching messages.
    const dateIds = await client.search({ since: from, before: to } as never);
    const envelopes = await client.fetchAll(Array.isArray(dateIds) ? dateIds : [], { envelope: true } as never) as Array<{ uid: number; envelope?: { subject?: string } }>;
    const isTargetSubject = (value: string | undefined) => {
      const subject = value ?? "";
      return (subject.includes("滴滴") && (subject.includes("发票") || subject.includes("行程"))) || (subject.includes("票根") && subject.includes("发票"));
    };
    const ids = envelopes.filter((message) => matchesTargetSubject(message.envelope?.subject)).map((message) => message.uid);
    const messages = await client.fetchAll(ids, { envelope: true, source: true } as never, { uid: true } as never);
    for (const message of messages as Array<{ uid: number; envelope?: { subject?: string }; source?: Buffer }>) {
      if (!message.source || !matchesTargetSubject(message.envelope?.subject)) continue;
      const parsed = await simpleParser(message.source);
      for (const [index, attachment] of parsed.attachments.entries()) {
        const name = attachment.filename ?? `邮件${message.uid}-附件${index + 1}`;
        if (!/\.(pdf|zip)$/i.test(name)) continue;
        await writeFile(join(destination, `${message.uid}-${index + 1}-${name.replace(/[\\/:*?"<>|]/g, "_")}`), attachment.content); downloads++;
      }
    }
  } finally { lock.release(); await client.logout(); }
  console.log(`已下载 ${downloads} 个 PDF / ZIP 附件到 ${destination}`);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
