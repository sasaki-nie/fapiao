/** Sends only renamed PDFs and Excel; raw input attachments are never sent. */
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import nodemailer from "nodemailer";
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });

async function main() {
  const output = resolve(process.argv[2] ?? "outputs"); const renamed = join(output, "已重命名PDF"); const zip = new JSZip();
  for (const file of (await readdir(renamed)).filter((name) => name.toLowerCase().endsWith(".pdf"))) zip.file(file, await readFile(join(renamed, file)));
  const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST ?? "smtp.163.com", port: 465, secure: true, auth: { user: process.env.IMAP_USER ?? "gpt_test01@163.com", pass: process.env.IMAP_AUTH_CODE } });
  await transport.sendMail({ from: process.env.IMAP_USER ?? "gpt_test01@163.com", to: process.env.DELIVERY_EMAIL ?? "brynn.x.zhou@cn.pwc.com", subject: "发票整理结果", text: "附件为本次整理后的发票汇总表及重命名 PDF。", attachments: [{ filename: "发票汇总.xlsx", content: await readFile(join(output, "发票汇总.xlsx")) }, { filename: "已重命名PDF.zip", content: await zip.generateAsync({ type: "nodebuffer" }) }] });
  console.log("交付邮件已发送。");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
