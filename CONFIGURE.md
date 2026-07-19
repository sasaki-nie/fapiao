# 163 邮箱连接

在 163 邮箱设置中开启 IMAP/SMTP 并生成客户端授权密码。该密码仅在本机或受控服务器的私密配置中使用，**不是登录密码**，不要放进对话。

请将 `.env.example` 复制为 `.env.local`，只填写 `IMAP_AUTH_CODE`。`.env.local` 已被排除在版本控制之外。每次运行前在网页中选择日期，或在同一文件中临时填写 `INVOICE_DATE_FROM` 与 `INVOICE_DATE_TO`。依次运行 `pnpm fetch:mail`、`pnpm process:invoices`、`pnpm deliver:results`。

工具只处理两个指定主题及日期范围内的 PDF / ZIP；交付邮件只发送 `发票汇总.xlsx` 与重命名后的 PDF 压缩包。
