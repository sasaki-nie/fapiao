import test from "node:test";
import assert from "node:assert/strict";
import { parseDocument, parseHighwayXml, sequenceDocuments, toExcelRows } from "../lib/invoice-rules";

const invoice = parseDocument("滴滴出行 增值税电子普通发票\n行程日期：2026年1月1日\n价税合计：￥20.00\n金额：18.87\n税率 6%\n发票号码：123456789012", "didi-invoice.pdf")!;
const itinerary = parseDocument("滴滴出行行程报销单\n行程日期：2026年1月1日\n实收金额：20.00\n订单号：DD202601010001", "didi-trip.pdf")!;
const pairedInvoice = { ...invoice, orderKey: "DD202601010001" };
const highway = parseDocument("票根 人工收费车道电子发票\n交易日期：2026年1月3日\n价税合计：36.50\n金额：34.43\n税率：6%\n发票号码：987654321098", "highway.pdf")!;

test("解析滴滴和高速费发票字段", () => {
  assert.equal(invoice.kind, "发票"); assert.equal(invoice.tripDate, "2026-01-01"); assert.equal(invoice.grossAmount, 20);
  assert.equal(invoice.netAmount, 18.87); assert.equal(invoice.taxRate, "6%"); assert.equal(highway.source, "高速费");
});
test("同订单的发票与行程单共用序号且相邻", () => {
  const result = sequenceDocuments([highway, itinerary, pairedInvoice]);
  assert.deepEqual(result.map((row) => [row.sequence, row.kind]), [[1, "发票"], [1, "行程单"], [2, "发票"]]);
  assert.equal(result[0].renamedFile, "1-发票-1月1日-20元.pdf");
});
test("没有订单号的同金额文件不强行配对", () => {
  const withoutOrder = { ...invoice, orderKey: null, originalName: "unknown-invoice.pdf" };
  const result = sequenceDocuments([withoutOrder, itinerary]);
  assert.deepEqual(result.map((row) => row.sequence), [1, 2]);
});
test("唯一的同日同金额滴滴发票与行程单可以作为同一行程配对", () => {
  const invoiceWithoutOrder = { ...invoice, orderKey: null };
  const itineraryWithoutOrder = { ...itinerary, orderKey: null };
  const result = sequenceDocuments([invoiceWithoutOrder, itineraryWithoutOrder]);
  assert.deepEqual(result.map((row) => [row.sequence, row.kind]), [[1, "发票"], [1, "行程单"]]);
});
test("Excel 行包含所要求字段", () => {
  const row = toExcelRows(sequenceDocuments([highway]))[0];
  assert.deepEqual(Object.keys(row), ["序号", "文件类型", "行程日期", "含税金额", "不含税金额", "主要税率", "发票号", "来源", "重命名文件"]);
});
test("解析票根 XML 中的高速费票据字段", () => {
  const xml = "<EInvoice><EInvoiceData><BasicInformation><TotalAmWithoutTax>10.68</TotalAmWithoutTax><TotalTax-includedAmount>11.00</TotalTax-includedAmount></BasicInformation><IssuItemInformation><TaxRate>0.03</TaxRate></IssuItemInformation><AdditionalInformation><Remark>沪A 2026-07-17 19:40:02</Remark></AdditionalInformation></EInvoiceData><TaxSupervisionInfo><InvoiceNumber>26317000002578793555</InvoiceNumber></TaxSupervisionInfo></EInvoice>";
  const parsed = parseHighwayXml(xml, "highway.xml")!;
  assert.deepEqual([parsed.source, parsed.tripDate, parsed.grossAmount, parsed.netAmount, parsed.taxRate], ["高速费", "2026-07-17", 11, 10.68, "3%"]);
  assert.equal(sequenceDocuments([parsed])[0].renamedFile, "1-高速发票-7月17日-11元.pdf");
});
