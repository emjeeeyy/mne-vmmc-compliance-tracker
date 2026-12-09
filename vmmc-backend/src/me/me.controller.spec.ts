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
    const controller = new MeController(nothing, nothing, nothing, nothing, nothing, nothing, nothing, { exportActivityLogs } as never);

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
    const controller = new MeController(nothing, nothing, nothing, { countMineUnread } as never, nothing, nothing, nothing, nothing);

    await expect(controller.getMyUnreadCount({ id: 'emp-1' } as never)).resolves.toEqual({ unread: 4 });
    expect(countMineUnread).toHaveBeenCalledWith('emp-1');
  });
});
