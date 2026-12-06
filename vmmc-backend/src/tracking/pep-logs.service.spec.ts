import { ForbiddenException } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { PepLogsService } from './pep-logs.service';

describe('PepLogsService.update', () => {
  it.each(['STAFF', 'UNIT_HEAD'] as const)(
    'refuses a %s in plain words that name no office, before touching the database',
    async (role) => {
      const service = new PepLogsService({} as never);
      const person = { role } as EmployeeContext;

      await expect(service.update(person, 'log-1', {} as never)).rejects.toThrow(
        new ForbiddenException('Only an administrator may update a PEP log.'),
      );
    },
  );
});
