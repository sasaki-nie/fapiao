declare module "mailparser" {
  export function simpleParser(source: Buffer): Promise<{ attachments: Array<{ filename?: string; content: Buffer }> }>;
}

declare module "nodemailer" {
  const nodemailer: { createTransport(options: unknown): { sendMail(message: unknown): Promise<unknown> } };
  export default nodemailer;
}
