import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { DocumentsController } from './documents.controller';

describe('DocumentsController — who may call what', () => {
  it('PATCH /documents/:id/review is ADMIN-only at the route level, not just inside the service', () => {
    // Clearing someone is a signed sign-off by the TB DOTS administrator. A unit head was once allowed here, which
    // gave them a reject-only half-feature (approving needs a signature and only admins can save one). The service
    // refuses non-admins too; this guards the decorator so the route itself cannot quietly widen again.
    expect(Reflect.getMetadata(ROLES_KEY, DocumentsController.prototype.review)).toEqual(['ADMIN']);
  });
});

describe('DocumentsController: an administrator has no documents of their own', () => {
  it('POST /documents is for staff and unit heads only (an upload is always the uploader\'s own document)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, DocumentsController.prototype.upload)).toEqual(['STAFF', 'UNIT_HEAD']);
  });
});
