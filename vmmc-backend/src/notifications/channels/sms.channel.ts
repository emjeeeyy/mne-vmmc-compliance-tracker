import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const IPROG_URL = 'https://www.iprogsms.com/api/v1/sms_messages';
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [500, 1500];
const TIMEOUT_MS = 10_000;

export interface ChannelResult {
  /** SKIPPED: nothing was attempted because there is nowhere to send it (a person with no mobile number). It is not a failure,
   * and the log says so, so a missing number is not mistaken for the gateway being down. */
  status: 'SENT' | 'FAILED' | 'LOGGED' | 'SKIPPED';
  providerRef: string | null;
  retryCount: number;
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 639XXXXXXXXX for any way a Philippine mobile number is written (09…, +63 9…, 9…), or null if it is not one. */
function toPhMobile(raw: string): string | null {
  const national = /^(?:63|0)?(9\d{9})$/.exec(raw.replace(/\D/g, ''))?.[1];
  return national ? `63${national}` : null;
}

/** Typed punctuation (long dash, curly quotes, ellipsis) is outside the basic SMS alphabet and shrinks one text from 160
 * characters to 70. The app and the email keep it; the text does not. */
function plainText(message: string): string {
  return message
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ');
}

/** The server log keeps only the last four digits of a phone number. */
const mask = (phone: string) => `***${phone.slice(-4)}`;

/**
 * Sends through iProg SMS, a Philippine gateway. A real text leaves only when BOTH are set:
 * IPROG_API_TOKEN, and SMS_ALLOWED_NUMBERS holding the recipient (comma-separated, or "*" for everyone).
 * Otherwise the text is only logged. The list is there because the demo accounts have made-up numbers in a real mobile
 * format: without it, the first nightly scan with a token would text strangers and spend the credits.
 */
@Injectable()
export class SmsChannel {
  private readonly logger = new Logger(SmsChannel.name);

  constructor(private readonly configService: ConfigService) {}

  async send(phone: string, message: string): Promise<ChannelResult> {
    const token = this.configService.get<string>('IPROG_API_TOKEN')?.trim();
    const text = plainText(message);
    if (!token) return this.logOnly(phone, text, 'no iProg token is set');

    const number = toPhMobile(phone);
    if (!number) {
      this.logger.warn(
        `SMS not sent: ${mask(phone)} is not a Philippine mobile number.`,
      );
      return { status: 'FAILED', providerRef: null, retryCount: 0 };
    }
    if (!this.isAllowed(number))
      return this.logOnly(
        phone,
        text,
        'the number is not in SMS_ALLOWED_NUMBERS',
      );

    for (let attempt = 0; ; attempt++) {
      let problem: string;
      let tryAgain = false;
      try {
        const res = await fetch(IPROG_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_token: token,
            phone_number: number,
            message: text,
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.ok) {
          // iProg can say no inside an HTTP 200, so the answer's own status is the one that counts.
          const data = (await res.json()) as {
            status?: number;
            message?: string;
            message_id?: string;
          };
          if (Number(data.status) === 200)
            return {
              status: 'SENT',
              providerRef: data.message_id ?? null,
              retryCount: attempt,
            };
          problem = `iProg refused it: ${data.message ?? String(data.status)}`;
        } else {
          problem = `iProg answered ${res.status}`;
          tryAgain = res.status === 429 || res.status >= 500;
        }
      } catch (err) {
        problem = String(err);
        // A TypeError is fetch's "could not get through". After a time-out or an unreadable answer iProg may already have
        // the text, so sending again could deliver (and charge) it twice.
        tryAgain = err instanceof TypeError;
      }

      if (!tryAgain || attempt === MAX_ATTEMPTS - 1) {
        this.logger.error(`SMS to ${mask(number)} failed: ${problem}`);
        return { status: 'FAILED', providerRef: null, retryCount: attempt };
      }
      await sleep(BACKOFF_MS[attempt]);
    }
  }

  private isAllowed(number: string): boolean {
    const listed = (this.configService.get<string>('SMS_ALLOWED_NUMBERS') ?? '')
      .split(',')
      .map((entry) => entry.trim());
    return (
      listed.includes('*') ||
      listed.some((entry) => toPhMobile(entry) === number)
    );
  }

  private logOnly(phone: string, text: string, why: string): ChannelResult {
    this.logger.log(`[SMS logged only, ${why}] to ${mask(phone)}: ${text}`);
    return { status: 'LOGGED', providerRef: null, retryCount: 0 };
  }
}
