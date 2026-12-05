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
 * Stores sent messages in `sentEmails` so integration tests can inspect verification & reset tokens.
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
