import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { PDFParse } from "pdf-parse";
import { excelColumns, parseDocument, parseHighwayXml, sequenceDocuments, toExcelRows } from "../lib/invoice-rules";

type BinaryFile = { name: string; data: Buffer };

async function collectFiles(folder: string): Promise<BinaryFile[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const result: BinaryFile[] = [];
  for (const entry of entries) {
    const absolute = join(folder, entry.name);
    if (entry.isDirectory()) result.push(...await collectFiles(absolute));
    if (entry.isFile() && [".pdf", ".zip"].includes(extname(entry.name).toLowerCase())) result.push({ name: entry.name, data: await readFile(absolute) });
  }
  return result;
}

async function expandZip(file: BinaryFile) {
  if (extname(file.name).toLowerCase() !== ".zip") return [file];
  const zip = await JSZip.loadAsync(file.data);
  const extracted: BinaryFile[] = [];
  for (const [name, item] of Object.entries(zip.files)) {
    if (!item.dir && [".pdf", ".xml"].includes(extname(name).toLowerCase())) extracted.push({ name: basename(name), data: Buffer.from(await item.async("uint8array")) });
  }
  return extracted;
}

async function pdfText(data: Buffer) {
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try { return (await parser.getText()).text; } finally { await parser.destroy(); }
}

async function main() {
  const inputFolder = resolve(process.argv[2] ?? "inputs");
  const outputFolder = resolve(process.argv[3] ?? `outputs/${new Date().toISOString().slice(0, 10)}`);
  const renamedFolder = join(outputFolder, "已重命名PDF");
  await mkdir(renamedFolder, { recursive: true });

  const expandedFiles = (await Promise.all((await collectFiles(inputFolder)).map(expandZip))).flat();
  // A mail client or a user may keep both a ZIP and its already-extracted PDF.
  // De-duplicate by binary content so the invoice is never entered twice.
  const seen = new Set<string>();
  const allFiles = expandedFiles.filter((file) => {
    const digest = createHash("sha256").update(file.data).digest("hex");
    if (seen.has(digest)) return false;
    seen.add(digest);
    return true;
  });
  const highwayXml = allFiles.filter((file) => extname(file.name).toLowerCase() === ".xml").map((file) => parseHighwayXml(file.data.toString("utf8"), file.name)).filter(Boolean);
  const parsed = [] as Array<{ document: NonNullable<ReturnType<typeof parseDocument>> & { _inputId: number }; data: Buffer }>;
  const skipped: string[] = [];
  for (const file of allFiles.filter((candidate) => extname(candidate.name).toLowerCase() === ".pdf")) {
    try {
      const fingerprint = file.name.match(/[a-f0-9]{16,}/i)?.[0];
      const xmlDocument = fingerprint && highwayXml.find((document) => document?.originalName.includes(fingerprint));
      const document = xmlDocument ? { ...xmlDocument, originalName: file.name } : parseDocument(await pdfText(file.data), file.name);
      if (document && (document.source === "滴滴" || document.source === "高速费")) parsed.push({ document: { ...document, _inputId: parsed.length }, data: file.data });
      else skipped.push(`${file.name}（不是目标发票或行程单）`);
    } catch { skipped.push(`${file.name}（无法读取 PDF 文字层）`); }
  }

  const ordered = sequenceDocuments(parsed.map((item) => item.document));
  for (const row of ordered) {
    const file = parsed[(row as typeof row & { _inputId: number })._inputId];
    if (file) await writeFile(join(renamedFolder, row.renamedFile), file.data);
  }
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.json_to_sheet(toExcelRows(ordered), { header: [...excelColumns] });
  worksheet["!cols"] = [8, 12, 15, 14, 14, 12, 20, 12, 38].map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(workbook, worksheet, "发票汇总");
  XLSX.writeFile(workbook, join(outputFolder, "发票汇总.xlsx"));
  await writeFile(join(outputFolder, "处理说明.txt"), `成功整理：${ordered.length} 份\n跳过：${skipped.length} 份\n\n${skipped.join("\n")}`);
  console.log(`完成：${outputFolder}`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
