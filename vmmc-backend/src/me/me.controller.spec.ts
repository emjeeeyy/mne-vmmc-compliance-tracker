import { BadRequestException } from '@nestjs/common';
import { UNREAD_COUNT_PATH } from '../audit/audit.interceptor';
import { MeController } from './me.controller';
import {
  SecurityService,
  TWO_FACTOR_REQUIRED_MESSAGE,
} from './security.service';

describe('MeController two-factor route', () => {
  // The route stays only so an older frontend, which still draws a switch, gets a clear answer. What matters is that the
  // caller's own value reaches the service: a route that always passed `true` would answer "on" to a request to turn it off.
  const build = () => {
    const securityService = new SecurityService({} as never);
    const spy = jest.spyOn(securityService, 'updateTwoFactor');
    const nothing = {} as never;
    const controller = new MeController(
      nothing,
      nothing,
      nothing,
      nothing,
      securityService,
      nothing,
      nothing,
    );
    return { controller, spy };
  };

  it('passes a request to turn it off through, so the service can refuse it', () => {
    const { controller, spy } = build();

    expect(() => controller.updateTwoFactor({ enabled: false })).toThrow(
      new BadRequestException(TWO_FACTOR_REQUIRED_MESSAGE),
    );
    expect(spy).toHaveBeenCalledWith(false);
  });

  it('accepts a request to turn it on and answers that it is on', () => {
    const { controller, spy } = build();

    expect(controller.updateTwoFactor({ enabled: true })).toEqual({
      twoFactorEnabled: true,
    });
    expect(spy).toHaveBeenCalledWith(true);
  });
});

describe('MeController activity log download', () => {
  it('is its own route, GET /me/activity-logs/export, and asks for the caller\'s log only', async () => {
    const exportActivityLogs = jest.fn().mockResolvedValue({ items: [], truncated: false });
    const nothing = {} as never;
    const controller = new MeController(nothing, nothing, nothing, nothing, nothing, nothing, { exportActivityLogs } as never);

    expect(Reflect.getMetadata('path', MeController.prototype.exportActivityLogs)).toBe('activity-logs/export');
    expect(Reflect.getMetadata('method', MeController.prototype.exportActivityLogs)).toBe(0); // RequestMethod.GET
    await expect(controller.exportActivityLogs({ id: 'emp-1' } as never)).resolves.toEqual({ items: [], truncated: false });
    expect(exportActivityLogs).toHaveBeenCalledWith({ id: 'emp-1' });
  });
});

describe('MeController unread count', () => {
  it('is the very route the activity log leaves out, so a rename cannot quietly fill the log again', () => {
    const route = Reflect.getMetadata('path', MeController.prototype.getMyUnreadCount) as string;
    expect(`/api/${Reflect.getMetadata('path', MeController) as string}/${route}`).toBe(UNREAD_COUNT_PATH);
  });

  it('counts the caller’s own notices', async () => {
    const countMineUnread = jest.fn().mockResolvedValue({ unread: 4 });
    const nothing = {} as never;
    const controller = new MeController(nothing, nothing, { countMineUnread } as never, nothing, nothing, nothing, nothing);

    await expect(controller.getMyUnreadCount({ id: 'emp-1' } as never)).resolves.toEqual({ unread: 4 });
    expect(countMineUnread).toHaveBeenCalledWith('emp-1');
  });
});

describe('MeController routes', () => {
  // Every route the controller answers, as "METHOD path". Read from the same decorators Nest reads, so a route that is
  // still wired up shows here whether or not any screen calls it.
  const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH']; // RequestMethod's numbering
  const routes = Object.getOwnPropertyNames(MeController.prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => (MeController.prototype as unknown as Record<string, unknown>)[name])
    .filter((handler): handler is () => unknown => typeof handler === 'function' && Reflect.getMetadata('path', handler) !== undefined)
    .map((handler) => `${METHODS[Reflect.getMetadata('method', handler) as number]} ${Reflect.getMetadata('path', handler) as string}`);

  // No screen has called these since 9 December 2026 (there is no PIN, and the Data Privacy switches were saved and never read),
  // and both repos are deployed, so an older frontend can no longer meet a missing route.
  it('no longer has the PIN route or the two privacy-settings routes', () => {
    expect(routes).not.toContain('PATCH security/pin');
    expect(routes).not.toContain('GET privacy-settings');
    expect(routes).not.toContain('PATCH privacy-settings');
  });

  it('keeps the routes next to them that screens do call', () => {
    expect(routes).toEqual(
      expect.arrayContaining(['PATCH security/password', 'PATCH security/two-factor', 'GET performance-stats', 'GET activity-logs']),
    );
  });
});
