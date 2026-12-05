import type { AppEnv } from '../config/env.js';

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailProvider {
  send(email: OutboundEmail): Promise<void>;
}

/**
 * In-memory / console email provider for development and automated tests.
 */
export class ConsoleEmailProvider implements EmailProvider {
  readonly sentEmails: OutboundEmail[] = [];
  private readonly quiet: boolean;

  constructor(quiet = false) {
    this.quiet = quiet;
  }

  async send(email: OutboundEmail): Promise<void> {
    this.sentEmails.push(email);
    if (!this.quiet) {
      console.info(`[EmailProvider:console] To=${email.to} Subject="${email.subject}"`);
    }
  }
}

/**
 * Transactional email via Resend REST API (zero extra npm dependencies).
 */
export class ResendEmailProvider implements EmailProvider {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(email: OutboundEmail): Promise<void> {
    const res = await this.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: this.from,
        to: [email.to],
        subject: email.subject,
        text: email.text,
        ...(email.html ? { html: email.html } : {}),
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Resend email delivery failed (${res.status}): ${body}`);
    }
  }
}

export function createEmailProvider(env: AppEnv): EmailProvider {
  if (env.EMAIL_PROVIDER === 'resend') {
    if (!env.EMAIL_RESEND_API_KEY) {
      throw new Error('EMAIL_RESEND_API_KEY is required when EMAIL_PROVIDER=resend');
    }
    return new ResendEmailProvider(env.EMAIL_RESEND_API_KEY, env.EMAIL_FROM);
  }
  return new ConsoleEmailProvider(env.NODE_ENV === 'test');
}
