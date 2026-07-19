"use client";

import { ChangeEvent, useMemo, useState } from "react";

type Item = { id: number; kind: "发票" | "行程单"; date: string; amount: string; source: string; status: "已识别" | "待处理" };

const initialItems: Item[] = [
  { id: 1, kind: "发票", date: "2026-01-01", amount: "¥20.00", source: "滴滴出行", status: "已识别" },
  { id: 1, kind: "行程单", date: "2026-01-01", amount: "¥20.00", source: "滴滴出行", status: "已识别" },
  { id: 2, kind: "发票", date: "2026-01-03", amount: "¥36.50", source: "票根（高速费）", status: "已识别" },
];

export default function Home() {
  const [from, setFrom] = useState("2026-01-01");
  const [to, setTo] = useState("2026-01-31");
  const [mailbox, setMailbox] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [deliveryEmail, setDeliveryEmail] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [items, setItems] = useState<Item[]>(initialItems);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const ready = useMemo(() => items.filter((item) => item.status === "已识别").length, [items]);

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    setFiles(selected);
    setNotice(selected.length ? `已加入 ${selected.length} 个附件。上传样本后将按同一规则解析。` : null);
  }

  async function runDemo() {
    if (!mailbox || !authCode || !deliveryEmail || !from || !to) {
      setNotice("请完整填写报销邮箱、客户端授权码、日期范围和交付邮箱。");
      return;
    }
    setRunning(true);
    setNotice("正在读取目标邮件、整理票据并发送交付包…");
    try {
      const response = await fetch("/api/process", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mailbox, authCode, from, to, deliveryEmail }) });
      const result = await response.json() as { ok?: boolean; error?: string; records?: Array<{ sequence: number; kind: Item["kind"]; date: string | null; amount: number | null; filename: string }> };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "处理失败");
      if (result.records) setItems(result.records.map((row) => ({ id: row.sequence, kind: row.kind, date: row.date ?? "待确认", amount: row.amount === null ? "待确认" : `¥${row.amount.toFixed(2)}`, source: row.filename.includes("高速") ? "高速费" : "滴滴出行", status: "已识别" })));
      setNotice(`处理完成：已识别 ${result.records?.length ?? 0} 条记录，交付邮件已发送。`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "处理失败，请检查邮箱授权码和日期范围。");
    } finally {
      setAuthCode("");
      setRunning(false);
    }
  }

  return (
    <main className="app-shell">
      <section className="sidebar">
        <div className="brand"><span className="brand-mark">￥</span><span>票据管家</span></div>
        <nav>
          <a className="nav-active" href="#task">本次整理</a>
          <a href="#results">整理结果</a>
          <a href="#rules">处理规则</a>
        </nav>
        <div className="sidebar-note">
          <span className="secure-dot" /> 仅处理本次选择的邮件与附件
        </div>
      </section>

      <section className="content">
        <header>
          <div><p className="eyebrow">INVOICE WORKSPACE</p><h1>发票整理，交给我。</h1><p className="subhead">从 163 邮箱提取滴滴与高速费票据，自动归档、命名并生成报销清单。</p></div>
          <button className="help" onClick={() => setNotice("163 邮箱通常使用 IMAP 授权码连接；授权码是一次性生成的专用密码，不是你的登录密码。")}>什么是邮箱授权？</button>
        </header>

        <section id="task" className="panel task-panel">
          <div className="panel-title"><div><p className="step">01 / 创建任务</p><h2>填写本次报销任务</h2></div><span className="badge">一次性授权</span></div>
          <div className="form-grid">
            <label>报销邮箱<input type="email" value={mailbox} onChange={(e) => setMailbox(e.target.value)} placeholder="xxx@163.com" autoComplete="email" /></label>
            <label>客户端授权码<input type="password" value={authCode} onChange={(e) => setAuthCode(e.target.value)} placeholder="邮箱设置中生成的授权码" autoComplete="off" /></label>
            <label>开始日期<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>结束日期<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <label>交付公司邮箱<input type="email" value={deliveryEmail} onChange={(e) => setDeliveryEmail(e.target.value)} placeholder="xxx@cn.pwc.com" autoComplete="email" /></label>
          </div>
          <div className="security-copy"><span className="secure-dot" /> 客户端授权码只用于本次任务连接邮箱；不会保存到浏览器、Excel、结果包或任务历史。</div>
          <div className="mail-rules"><span>筛选主题</span><code>滴滴出行电子发票及行程报销单</code><code>【票根】人工收费车道电子发票</code></div>
          <div className="task-actions">
            <button className="primary" onClick={runDemo} disabled={running}>{running ? "正在整理…" : "开始整理"}</button>
            <label className="secondary file-picker">先上传样本 PDF / ZIP<input type="file" accept=".pdf,.zip" multiple onChange={chooseFiles} /></label>
            {files.length > 0 && <span className="file-count">已选 {files.length} 个文件</span>}
          </div>
        </section>

        {notice && <div className="notice" role="status">{notice}</div>}

        <section id="results" className="panel result-panel">
          <div className="panel-title"><div><p className="step">02 / 复核结果</p><h2>已识别 {ready} 份票据记录</h2></div><button className="download" onClick={() => setNotice("导出功能将在接入真实邮件与样本验证后启用。")}>导出交付包</button></div>
          <div className="table-wrap"><table><thead><tr><th>序号</th><th>类型</th><th>行程日期</th><th>含税金额</th><th>来源</th><th>新文件名</th><th>状态</th></tr></thead><tbody>{items.map((item, index) => <tr key={`${item.id}-${item.kind}`}><td className="sequence">{item.id}</td><td><span className={`kind ${item.kind === "行程单" ? "trip" : "invoice"}`}>{item.kind}</span></td><td>{item.date}</td><td>{item.amount}</td><td>{item.source}</td><td className="filename">{item.id}-{item.kind}-{item.date.slice(5).replace("-", "月")}日-{item.amount.replace("¥", "")}元.pdf</td><td><span className="status">{item.status}</span></td></tr>)}</tbody></table></div>
          <p className="table-hint">同一滴滴订单的发票与行程单会相邻排列并共享序号；高速费 ZIP 将自动解压，仅保留其中的发票 PDF。</p>
        </section>

        <section id="rules" className="rule-grid"><article><span>1</span><h3>按行程日排序</h3><p>滴滴发票和行程单均使用行程发生当日；同一订单始终相邻。</p></article><article><span>2</span><h3>提取关键字段</h3><p>时间、含税金额、不含税金额、主要税率与发票号全部写入 Excel。</p></article><article><span>3</span><h3>只发送交付文件</h3><p>邮件仅发送重命名后的 PDF 和 Excel，不包含原始 ZIP 或原附件。</p></article></section>
      </section>
    </main>
  );
}
