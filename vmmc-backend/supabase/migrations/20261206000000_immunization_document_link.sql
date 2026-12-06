-- A dose that came from a staff member's uploaded certificate now remembers which document it came from.
--
-- Staff can upload an immunization certificate (documents.doc_type = 'IMMUNIZATION', a value the tracking_type enum already
-- had). When an administrator approves it they record the vaccine and dose, and that becomes an ordinary row in this table,
-- the same table the registry and the staff dashboard already read. `document_id` is the link back to the certificate:
--   * provenance: which signed-off upload justifies this dose (a dose an administrator typed in directly has none);
--   * once only: the unique index below means one document can produce at most one dose, so an approval that is retried
--     after a half-finished first attempt cannot record the same dose twice.
--
-- Nothing else changes: doses entered directly keep a null document_id, and no existing row is touched. Apply this BEFORE
-- the first immunization certificate is approved (the backend writes this column only on that path; everything else is
-- unaffected until then).
alter table immunizations
  add column document_id uuid references documents(id) on delete set null;

create unique index immunizations_document_id_key
  on immunizations (document_id)
  where document_id is not null;
