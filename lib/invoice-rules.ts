export type DocumentKind = "发票" | "行程单";

export type ParsedDocument = {
  kind: DocumentKind;
  source: "滴滴" | "高速费";
  tripDate: string | null;
  grossAmount: number | null;
  netAmount: number | null;
  taxRate: string | null;
  invoiceNumber: string | null;
  orderKey: string | null;
  originalName: string;
  text: string;
};

export type OutputRow = ParsedDocument & {
  sequence: number;
  renamedFile: string;
};

const datePattern = /(?:出行日期|行程起止日期|行程日期|乘车日期|交易日期|开票日期|日期)\s*[：:]?\s*(20\d{2})[年\/.\-](\d{1,2})[月\/.\-](\d{1,2})/i;
const amountPatterns = [/(?:价\s*税\s*合\s*计)[\s\S]{0,40}?(\d+(?:\.\d{1,2})?)\s*[￥¥]?/i, /(?:合计|实收金额|总金额|应付金额)\s*[：:]?\s*[￥¥]?\s*(\d+(?:\.\d{1,2})?)\s*(?:元)?/i];
const netPatterns = [/(?:合\s*计)\s*(\d+(?:\.\d{1,2})?)\s*[￥¥]/i, /(?:金额|不含税金额)\s*[：:]?\s*[￥¥]?\s*(\d+(?:\.\d{1,2})?)/i];
const invoicePatterns = [/(?:发票号码|发票号|号码)\s*[：:]?\s*(\d{8,20})/i, /(?:No\.)\s*(\d{8,20})/i];
const orderPatterns = [/(?:订单号|行程单号|行程编号|订单编号)\s*[：:]?\s*([A-Za-z0-9\-]{6,})/i];

function firstMatch(text: string, patterns: RegExp[]) {
  for (const pattern of patterns) {
    const matched = text.match(pattern);
    if (matched?.[1]) return matched[1];
  }
  return null;
}

function decimal(value: string | null) {
  if (!value) return null;
  const parsed = Number(value.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeDate(text: string) {
  for (const pattern of [/(?:出行日期)[\s\S]{0,160}?(20\d{2})[年\/.\-](\d{1,2})[月\/.\-](\d{1,2})/i, /(?:行程起止日期)\s*[：:]?\s*(20\d{2})[年\/.\-](\d{1,2})[月\/.\-](\d{1,2})/i]) {
    const match = text.match(pattern);
    if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  }
  const match = text.match(datePattern);
  if (!match) return null;
  return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
}

function xmlTag(text: string, tag: string) {
  const value = text.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1]?.trim();
  return value || null;
}

function mainTaxRate(text: string) {
  const all = [...text.matchAll(/(\d{1,2}(?:\.\d+)?)\s*%/g)].map((match) => match[1]);
  if (!all.length) return null;
  const frequency = new Map<string, number>();
  for (const rate of all) frequency.set(rate, (frequency.get(rate) ?? 0) + 1);
  return [...frequency.entries()].sort((a, b) => b[1] - a[1] || Number(b[0]) - Number(a[0]))[0][0] + "%";
}

function typeFrom(text: string, name: string): DocumentKind | null {
  const content = `${name}\n${text}`;
  if (/行程报销单|行程单|乘车行程/.test(content) && !/电子发票|增值税.*发票/.test(content)) return "行程单";
  if (/电子发票|增值税.*发票|发票联|票根/.test(content)) return "发票";
  return null;
}

export function isHighwayInvoice(text: string, name: string) {
  return /高速|通行费|票根|收费公路|人工收费车道/.test(`${name}\n${text}`) && /发票|电子票|增值税/.test(`${name}\n${text}`);
}

export function parseDocument(text: string, originalName: string): ParsedDocument | null {
  const kind = typeFrom(text, originalName);
  if (!kind) return null;
  const source = isHighwayInvoice(text, originalName) ? "高速费" : "滴滴";
  const grossAmount = decimal(firstMatch(text, amountPatterns));
  const netAmount = kind === "发票" ? decimal(firstMatch(text, netPatterns)) : null;
  return {
    kind, source, tripDate: normalizeDate(text), grossAmount, netAmount,
    taxRate: kind === "发票" ? mainTaxRate(text) : null,
    invoiceNumber: kind === "发票" ? firstMatch(text, invoicePatterns) : null,
    orderKey: firstMatch(text, orderPatterns), originalName, text,
  };
}

/** Parses the structured XML normally bundled with 票根 electronic invoices. */
export function parseHighwayXml(text: string, originalName: string): ParsedDocument | null {
  if (!/<EInvoice>|<TotalTax-includedAmount>/.test(text)) return null;
  const date = xmlTag(text, "Remark")?.match(/(20\d{2}-\d{2}-\d{2})/)?.[1] ?? xmlTag(text, "IssueTime");
  const rate = xmlTag(text, "TaxRate");
  return { kind: "发票", source: "高速费", tripDate: date ?? null,
    grossAmount: decimal(xmlTag(text, "TotalTax-includedAmount")), netAmount: decimal(xmlTag(text, "TotalAmWithoutTax")),
    taxRate: rate ? `${Number(rate) * 100}%` : null, invoiceNumber: xmlTag(text, "InvoiceNumber") ?? xmlTag(text, "EIid"),
    orderKey: null, originalName, text };
}

function pairKey(document: ParsedDocument) {
  if (document.orderKey) return `order:${document.orderKey}`;
  return `fallback:${document.source}:${document.tripDate ?? "unknown"}:${document.grossAmount ?? "unknown"}`;
}

function dateForName(date: string | null) {
  if (!date) return "日期待确认";
  const [, month, day] = date.match(/^\d{4}-(\d{2})-(\d{2})$/) ?? [];
  return `${Number(month)}月${Number(day)}日`;
}

function amountForName(amount: number | null) {
  return amount === null ? "金额待确认" : `${Number(amount.toFixed(2))}元`;
}

function nameKind(document: ParsedDocument) {
  return document.source === "高速费" && document.kind === "发票" ? "高速发票" : document.kind;
}

export function sequenceDocuments(documents: ParsedDocument[]): OutputRow[] {
  const groups = new Map<string, ParsedDocument[]>();
  for (const document of documents) {
    const fallbackKey = `fallback:${document.source}:${document.tripDate ?? "unknown"}:${document.grossAmount ?? "unknown"}`;
    const key = document.orderKey ? pairKey(document) : fallbackKey;
    groups.set(key, [...(groups.get(key) ?? []), document]);
  }
  const orderedGroups = [...groups.values()].flatMap((group) => {
    const hasOrder = group.some((document) => document.orderKey);
    const isOneInvoiceAndTrip = group.length === 2 && group.filter((document) => document.kind === "发票").length === 1 && group.filter((document) => document.kind === "行程单").length === 1;
    return hasOrder || isOneInvoiceAndTrip ? [group] : group.map((document) => [document]);
  }).sort((a, b) => (a[0].tripDate ?? "9999-12-31").localeCompare(b[0].tripDate ?? "9999-12-31"));
  return orderedGroups.flatMap((group, index) => {
    const sequence = index + 1;
    const shared = group.find((item) => item.kind === "发票") ?? group[0];
    return group.sort((a, b) => (a.kind === "发票" ? -1 : 1)).map((document) => ({
      ...document,
      sequence,
      renamedFile: `${sequence}-${nameKind(document)}-${dateForName(shared.tripDate ?? document.tripDate)}-${amountForName(shared.grossAmount ?? document.grossAmount)}.pdf`,
    }));
  });
}

export const excelColumns = ["序号", "文件类型", "行程日期", "含税金额", "不含税金额", "主要税率", "发票号", "来源", "重命名文件"] as const;

export function toExcelRows(rows: OutputRow[]) {
  return rows.map((row) => ({
    "序号": row.sequence, "文件类型": row.kind, "行程日期": row.tripDate ?? "待确认",
    "含税金额": row.grossAmount ?? "待确认", "不含税金额": row.netAmount ?? "待确认",
    "主要税率": row.taxRate ?? "", "发票号": row.invoiceNumber ?? "", "来源": row.source,
    "重命名文件": row.renamedFile,
  }));
}
