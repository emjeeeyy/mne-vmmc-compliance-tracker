import type { ConfigService } from '@nestjs/config';
import { SmsChannel } from './sms.channel';

const TOKEN = 'secret-token-value';
const OWNER = '+639171234567';

function build(env: Record<string, string | undefined>) {
  const config = {
    get: jest.fn((key: string) => env[key]),
  } as unknown as ConfigService;
  const channel = new SmsChannel(config);
  const lines: string[] = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    jest
      .spyOn(channel['logger'], level)
      .mockImplementation(
        (message: unknown) => void lines.push(String(message)),
      );
  }
  return { channel, lines };
}

const live = (allowed: string = OWNER) =>
  build({ IPROG_API_TOKEN: TOKEN, SMS_ALLOWED_NUMBERS: allowed });

const answer = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  }) as Response;
const queued = () =>
  answer({
    status: 200,
    message: 'Your SMS message has been successfully added to the queue.',
    message_id: 'iSms-XHYBk',
  });

describe('SmsChannel (iProg SMS)', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest
      .spyOn(global, 'fetch')
      .mockImplementation(() => Promise.resolve(queued()));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  /** Runs a send whose retries wait on timers. */
  async function settle<T>(work: Promise<T>): Promise<T> {
    await jest.runAllTimersAsync();
    return work;
  }

  describe('who can be texted', () => {
    it('only logs when no token is set', async () => {
      const { channel } = build({ SMS_ALLOWED_NUMBERS: '*' });
      await expect(channel.send(OWNER, 'Hello')).resolves.toEqual({
        status: 'LOGGED',
        providerRef: null,
        retryCount: 0,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([undefined, '', '  '])(
      'only logs when no number is listed (%j), even with a token',
      async (allowed) => {
        const { channel } = build({
          IPROG_API_TOKEN: TOKEN,
          SMS_ALLOWED_NUMBERS: allowed,
        });
        await expect(channel.send(OWNER, 'Hello')).resolves.toMatchObject({
          status: 'LOGGED',
        });
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it('only logs a number that is not on the list, such as a made-up demo number', async () => {
      const { channel } = live();
      await expect(
        channel.send('+639170000001', 'Hello'),
      ).resolves.toMatchObject({ status: 'LOGGED' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      '09171234567',
      '+639171234567',
      '639171234567',
      '9171234567',
      '0917 123 4567',
    ])('knows a listed number however it is written (%s)', async (written) => {
      const { channel } = live(`09998887777, ${written}`);
      await expect(channel.send(OWNER, 'Hello')).resolves.toMatchObject({
        status: 'SENT',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('texts everyone only when the list is a star', async () => {
      const { channel } = live('*');
      await expect(
        channel.send('+639170000001', 'Hello'),
      ).resolves.toMatchObject({ status: 'SENT' });
    });

    it.each(['', '12345', '+1 555 123 4567', '0917123456'])(
      'spends nothing on something that is not a Philippine mobile number (%j)',
      async (phone) => {
        const { channel } = live('*');
        await expect(channel.send(phone, 'Hello')).resolves.toEqual({
          status: 'FAILED',
          providerRef: null,
          retryCount: 0,
        });
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );
  });

  describe('what is sent', () => {
    const sent = () => {
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      return {
        url,
        init,
        body: JSON.parse(init.body as string) as Record<string, string>,
      };
    };

    it('posts the token, the number in 63 form and the message to iProg, and keeps its message id', async () => {
      const { channel } = live();
      await expect(
        channel.send(OWNER, 'Your clearance is due today.'),
      ).resolves.toEqual({
        status: 'SENT',
        providerRef: 'iSms-XHYBk',
        retryCount: 0,
      });

      const { url, init, body } = sent();
      expect(url).toBe('https://www.iprogsms.com/api/v1/sms_messages');
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
      expect(init.signal).toBeDefined();
      expect(body).toEqual({
        api_token: TOKEN,
        phone_number: '639171234567',
        message: 'Your clearance is due today.',
      });
    });

    it('swaps typed punctuation for plain, so one text stays one text', async () => {
      const { channel } = live();
      await channel.send(
        OWNER,
        'Open \u2014 submit \u2013 today\u2019s \u201Cresult\u201D\u2026\u00A0now \u2018ok\u2019',
      );
      expect(sent().body.message).toBe(
        "Open - submit - today's \"result\"... now 'ok'",
      );
    });

    it('keeps the Spanish letter in a name', async () => {
      const { channel } = live();
      await channel.send(OWNER, 'Hello Peña');
      expect(sent().body.message).toBe('Hello Peña');
    });
  });

  describe('when iProg does not accept it', () => {
    it('is FAILED when the answer says no inside a 200, and is not tried again', async () => {
      fetchMock.mockResolvedValue(
        answer({ status: 500, message: 'Invalid Token' }),
      );
      const { channel, lines } = live();
      await expect(channel.send(OWNER, 'Hello')).resolves.toMatchObject({
        status: 'FAILED',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(lines.join(' ')).toContain('Invalid Token');
    });

    it('is not tried again after a refusal such as an unverified account (403)', async () => {
      fetchMock.mockResolvedValue(answer({}, 403));
      const { channel } = live();
      await expect(channel.send(OWNER, 'Hello')).resolves.toMatchObject({
        status: 'FAILED',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([429, 500, 503])(
      'tries again after a %i and records how many tries it took',
      async (status) => {
        jest.useFakeTimers();
        fetchMock.mockResolvedValueOnce(answer({}, status));
        const { channel } = live();
        await expect(settle(channel.send(OWNER, 'Hello'))).resolves.toEqual({
          status: 'SENT',
          providerRef: 'iSms-XHYBk',
          retryCount: 1,
        });
        expect(fetchMock).toHaveBeenCalledTimes(2);
      },
    );

    it('tries again when iProg could not be reached, and gives up after three tries', async () => {
      jest.useFakeTimers();
      fetchMock.mockRejectedValue(new TypeError('fetch failed'));
      const { channel } = live();
      await expect(settle(channel.send(OWNER, 'Hello'))).resolves.toEqual({
        status: 'FAILED',
        providerRef: null,
        retryCount: 2,
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('does not send twice when the answer is only slow: iProg may already have taken it', async () => {
      fetchMock.mockRejectedValue(
        new DOMException('The operation timed out.', 'TimeoutError'),
      );
      const { channel } = live();
      await expect(channel.send(OWNER, 'Hello')).resolves.toMatchObject({
        status: 'FAILED',
        retryCount: 0,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not send twice when the answer cannot be read', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.reject(new SyntaxError('bad json')),
      });
      const { channel } = live();
      await expect(channel.send(OWNER, 'Hello')).resolves.toMatchObject({
        status: 'FAILED',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('the server log', () => {
    it('never holds the token or a whole phone number', async () => {
      const dev = build({});
      await dev.channel.send(OWNER, 'Hello');
      const refused = live();
      fetchMock.mockResolvedValue(
        answer({ status: 500, message: 'Invalid Token' }),
      );
      await refused.channel.send(OWNER, 'Hello');
      const everything = [...dev.lines, ...refused.lines].join(' ');
      expect(everything).toContain('4567');
      expect(everything).not.toContain('9171234567');
      expect(everything).not.toContain(TOKEN);
    });
  });
});
