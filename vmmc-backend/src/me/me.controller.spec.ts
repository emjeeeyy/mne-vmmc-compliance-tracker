import { BadRequestException } from '@nestjs/common';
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
