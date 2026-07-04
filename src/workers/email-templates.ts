import { type EmailTemplate } from '@/queues/contracts';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

type Context = Record<string, string>;

function layout(title: string, body: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f8fa;font-family:Helvetica,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr><td align="center" style="padding:32px 16px">
        <table role="presentation" width="520" cellpadding="0" cellspacing="0"
               style="background:#ffffff;border-radius:8px;border:1px solid #e1e4e8">
          <tr><td style="padding:24px 32px;border-bottom:1px solid #e1e4e8">
            <strong style="font-size:18px;color:#24292f">Payforge</strong>
          </td></tr>
          <tr><td style="padding:32px;color:#24292f;font-size:15px;line-height:1.6">
            <h2 style="margin:0 0 16px;font-size:20px">${title}</h2>
            ${body}
          </td></tr>
          <tr><td style="padding:16px 32px;border-top:1px solid #e1e4e8;color:#57606a;font-size:12px">
            Payforge is a sandbox payment platform. No real money moves here.
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

function button(href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${href}"
    style="background:#2da44e;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:600">${label}</a></p>
    <p style="color:#57606a;font-size:13px">Or copy this link into your browser:<br>${href}</p>`;
}

const templates: Record<EmailTemplate, (ctx: Context) => RenderedEmail> = {
  'verify-email': (ctx) => ({
    subject: 'Verify your Payforge email address',
    html: layout(
      `Welcome, ${ctx.firstName ?? 'there'}!`,
      `<p>Confirm your email address to activate your account. The link expires in 24 hours.</p>
       ${button(ctx.link ?? '#', 'Verify email')}`,
    ),
    text: `Welcome to Payforge! Verify your email address (expires in 24 hours): ${ctx.link}`,
  }),
  'password-reset': (ctx) => ({
    subject: 'Reset your Payforge password',
    html: layout(
      'Password reset requested',
      `<p>Hi ${ctx.firstName ?? 'there'}, we received a request to reset your password.
       The link expires in one hour. If this wasn't you, you can safely ignore this email.</p>
       ${button(ctx.link ?? '#', 'Reset password')}`,
    ),
    text: `Reset your Payforge password (expires in 1 hour): ${ctx.link}`,
  }),
  'password-changed': (ctx) => ({
    subject: 'Your Payforge password was changed',
    html: layout(
      'Password changed',
      `<p>Hi ${ctx.firstName ?? 'there'}, your password was just changed and all other sessions
       were signed out. If this wasn't you, reset your password immediately and contact support.</p>`,
    ),
    text: 'Your Payforge password was changed. If this was not you, reset it immediately.',
  }),
  'payment-receipt': (ctx) => ({
    subject: `Receipt from ${ctx.merchantName ?? 'Payforge'}`,
    html: layout(
      'Payment receipt',
      `<p><strong>${ctx.amount}</strong> — ${ctx.description ?? 'Payment'}</p>
       <p>Paid to ${ctx.merchantName ?? 'the merchant'}. Keep this email for your records.</p>`,
    ),
    text: `Receipt: ${ctx.amount} — ${ctx.description} (paid to ${ctx.merchantName})`,
  }),
  'invoice-created': (ctx) => ({
    subject: `Invoice ${ctx.number ?? ''} is ready`,
    html: layout(
      `Invoice ${ctx.number ?? ''}`,
      `<p>A new invoice for <strong>${ctx.amount}</strong> has been issued to you.</p>
       <p>It will be charged to your default payment method automatically.</p>`,
    ),
    text: `Invoice ${ctx.number} for ${ctx.amount} has been issued.`,
  }),
  'subscription-canceled': (ctx) => ({
    subject: 'Your subscription has been canceled',
    html: layout(
      'Subscription canceled',
      `<p>Your subscription to <strong>${ctx.planName ?? 'the plan'}</strong> has been canceled.
       You will not be charged again.</p>`,
    ),
    text: `Your subscription to ${ctx.planName} has been canceled.`,
  }),
};

export function renderEmail(template: EmailTemplate, context: Context): RenderedEmail {
  const render = templates[template];
  if (!render) {
    throw new Error(`Unknown email template: ${template}`);
  }
  return render(context);
}
