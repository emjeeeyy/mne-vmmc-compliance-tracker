import { CallHandler, ExecutionContext, ForbiddenException, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable, catchError, concatMap, from, map, throwError } from 'rxjs';
import { RequestWithEmployee } from '../auth/types/request-with-employee';
import { AuditService } from './audit.service';

const SKIPPED_PREFIXES = ['/api/health', '/api/auth', '/api/docs'];

/** The header bell asks for this by itself, about once a minute. It returns a number and no message, so nobody's record is
 * read; logging it filled the append-only log with lines no person caused. Opening the messages is still logged. */
export const UNREAD_COUNT_PATH = '/api/me/notifications/unread-count';

/**
 * The `me` module fans out into many distinct personal sub-resources (profile, devices,
 * activity logs, login history, ...) that all shared one `'me'` entity_type before, so the
 * Activity Logs feed showed a wall of identical "Accessed Profile" entries for what were
 * actually different pages/actions. Every other module already maps 1:1 to a meaningful
 * label, so only `me` needs the extra segment.
 */
export function deriveEntityType(path: string): string {
  const segments = path.split('/').filter(Boolean);
  const module = segments[1] ?? 'unknown'; // segments[0] is 'api'
  if (module === 'me' && segments[2]) return `me-${segments[2]}`;
  // A check of an import file saves nothing and the import itself saves a lot, so the feed must be able to tell them apart.
  // A staff list adds and changes people, so it is not filed with the health record imports.
  if (module === 'imports' && (segments[2] === 'check' || segments[2] === 'commit')) {
    return `imports-${segments[2]}${segments[3]?.toLowerCase() === 'staff' ? '-staff' : ''}`;
  }
  // Accepting adds a person and rejecting does not, so "Updated" would say too little.
  if (module === 'signup-requests' && (segments[3] === 'approve' || segments[3] === 'reject')) {
    return `signup-requests-${segments[3]}`;
  }
  return module;
}

function actionForMethod(method: string): string {
  switch (method) {
    case 'POST':
      return 'CREATE';
    case 'PATCH':
    case 'PUT':
      return 'UPDATE';
    case 'DELETE':
      return 'DELETE';
    default:
      return 'ACCESS';
  }
}

/**
 * Global request auditor. Guards run before interceptors, so a coarse
 * `@Roles()` rejection never reaches here — but fine-grained, in-handler
 * access checks (e.g. ComplianceRecordService.assertDossierAccess throwing
 * ForbiddenException on a cross-employee read) run inside the handler and
 * ARE observable here, so those denials get audit-logged too.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(private readonly auditService: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<RequestWithEmployee>();
    const path: string = request.originalUrl?.split('?')[0] ?? request.url;
    const automaticCount = request.method === 'GET' && path === UNREAD_COUNT_PATH;
    if (automaticCount || SKIPPED_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      return next.handle();
    }

    const actorId = request.employee?.id ?? null;
    if (!actorId) return next.handle();

    const entityType = deriveEntityType(path);
    const entityId = (request.params?.id ?? request.params?.employeeId ?? null) as string | null;
    const ipAddress = request.ip ?? null;
    const userAgent = request.headers['user-agent'] ?? null;
    const action = actionForMethod(request.method);

    return next.handle().pipe(
      concatMap((response) =>
        from(this.writeAudit({ actorId, action, entityType, entityId, ipAddress, userAgent })).pipe(map(() => response)),
      ),
      catchError((err: unknown) => {
        const failedAction = err instanceof ForbiddenException ? 'ACCESS_DENIED' : `FAILED_${action}`;
        return from(this.writeAudit({ actorId, action: failedAction, entityType, entityId, ipAddress, userAgent })).pipe(
          concatMap(() => throwError(() => err)),
        );
      }),
    );
  }

  private async writeAudit(params: Parameters<AuditService['log']>[0]) {
    try {
      await this.auditService.log(params);
    } catch (error) {
      const detail = error instanceof Error ? error.stack ?? error.message : String(error);
      this.logger.error(`Audit write failed for ${params.action}: ${detail}`);
    }
  }
}
