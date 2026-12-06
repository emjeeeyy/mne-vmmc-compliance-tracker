import { BadRequestException } from '@nestjs/common';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { ImportsController, ParseImportKindPipe } from './imports.controller';
import { ImportsService } from './imports.service';

describe('ImportsController', () => {
  it('is for administrators only: it writes health records for other people', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ImportsController)).toEqual(['ADMIN']);
  });

  it('is behind the sign-in and role guards, and no single route loosens the role', () => {
    const guards = Reflect.getMetadata('__guards__', ImportsController) as unknown[];
    expect(guards).toEqual([SupabaseAuthGuard, RolesGuard]);
    for (const route of ['kinds', 'check', 'commit'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, ImportsController.prototype[route])).toBeUndefined();
    }
  });

  it('answers the kinds request from the service', () => {
    const service = { kinds: () => [{ kind: 'PEP' }] } as unknown as ImportsService;
    expect(new ImportsController(service).kinds()).toEqual([{ kind: 'PEP' }]);
  });
});

describe('ParseImportKindPipe', () => {
  const pipe = new ParseImportKindPipe();

  it('reads the kinds as they are written in a web address, in any case', () => {
    expect(pipe.transform('immunization')).toBe('IMMUNIZATION');
    expect(pipe.transform('PEP')).toBe('PEP');
    expect(pipe.transform('pre-employment')).toBe('PRE_EMPLOYMENT');
  });

  it('refuses anything else, listing the kinds', () => {
    expect(() => pipe.transform('ape')).toThrow(BadRequestException);
    expect(() => pipe.transform('ape')).toThrow(/IMMUNIZATION, PEP, PRE_EMPLOYMENT/);
    expect(() => pipe.transform('')).toThrow(BadRequestException);
  });
});
