export interface AuditLogView {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actor: { id: string; fullName: string } | null;
  organizationId: string | null;
  branchId: string | null;
  diff: unknown;
  requestId: string | null;
  createdAt: string;
}
