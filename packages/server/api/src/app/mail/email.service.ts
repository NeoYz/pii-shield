import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * SMTP email sender. Without SMTP configuration it logs the message instead
 * of sending it, so invitations and password resets still work in dev.
 */
@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);
  transport: Pick<Transporter, 'sendMail'> | null = null;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const host = this.config.get<string>('SMTP_HOST');
    if (!host) {
      this.logger.warn(
        'SMTP_HOST is not set: emails are logged instead of sent.',
      );
      return;
    }
    const user = this.config.get<string>('SMTP_USER');
    this.transport = nodemailer.createTransport({
      host,
      port: Number(this.config.get<string>('SMTP_PORT') ?? 587),
      secure: (this.config.get<string>('SMTP_SECURE') ?? 'false') === 'true',
      auth: user
        ? { user, pass: this.config.get<string>('SMTP_PASS') ?? '' }
        : undefined,
    });
  }

  get enabled(): boolean {
    return this.transport !== null;
  }

  async send(email: OutgoingEmail): Promise<{ delivered: boolean }> {
    if (!this.transport) {
      this.logger.log(
        `[email] to=${email.to} subject="${email.subject}"\n${email.text}`,
      );
      return { delivered: false };
    }
    await this.transport.sendMail({
      from:
        this.config.get<string>('SMTP_FROM') ??
        'PII Shield <no-reply@pii-shield.local>',
      to: email.to,
      subject: email.subject,
      text: email.text,
      html: email.html ?? email.text.replace(/\n/g, '<br/>'),
    });
    return { delivered: true };
  }
}
