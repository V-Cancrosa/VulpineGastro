import nodemailer from 'nodemailer';

export function createEmailSender(env = process.env) {
  if (!env.SMTP_HOST) return null;
  const port = Number(env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SMTP_PORT musi być portem od 1 do 65535.');
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASS)) throw new Error('Skonfiguruj jednocześnie SMTP_USER i SMTP_PASS.');
  const from = env.SMTP_FROM || env.SMTP_USER;
  if (!from) throw new Error('Skonfiguruj SMTP_FROM lub SMTP_USER jako adres nadawcy.');
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: String(env.SMTP_SECURE || '').toLowerCase() === 'true',
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } } : {}),
  });
  return {
    sendMail(message) {
      return transport.sendMail({ ...message, from });
    },
  };
}
