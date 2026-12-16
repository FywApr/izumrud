import type {
  AccessAssignmentListView,
  AccessAssignmentRecordView,
  CreateEmployeeAccountResult,
  EmployeeAccountView,
  Paginated,
  ResetPasswordResult,
  ScopeType,
  UserAccountView,
} from '@izumrud/shared';
import { http } from './http';

export interface GrantAssignmentInput {
  userId: string;
  roleCode: string;
  scopeType: ScopeType;
  organizationId?: string;
  branchId?: string;
  validFrom?: string;
  validTo?: string;
}

/** Не кэшируем ответы с временным паролем. */
const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

/** Учётные записи и доступы (B2). Права и область данных проверяет сервер. */
export const accessAdminApi = {
  async employeeAccount(employeeId: string): Promise<EmployeeAccountView> {
    return (await http.get<EmployeeAccountView>(`/employees/${employeeId}/account`)).data;
  },
  /** Ответ содержит одноразовый temporaryPassword — не класть в кэш запросов. */
  async createAccount(
    employeeId: string,
    body: { email: string } | { existingUserId: string },
  ): Promise<CreateEmployeeAccountResult> {
    return (
      await http.post<CreateEmployeeAccountResult>(
        `/employees/${employeeId}/account`,
        body,
        NO_STORE,
      )
    ).data;
  },
  async block(userId: string, reason?: string): Promise<UserAccountView> {
    return (await http.post<UserAccountView>(`/users/${userId}/block`, { reason })).data;
  },
  async unblock(userId: string, reason?: string): Promise<UserAccountView> {
    return (await http.post<UserAccountView>(`/users/${userId}/unblock`, { reason })).data;
  },
  /** Ответ содержит одноразовый temporaryPassword — не класть в кэш запросов. */
  async resetPassword(userId: string): Promise<ResetPasswordResult> {
    return (await http.post<ResetPasswordResult>(`/users/${userId}/reset-password`, {}, NO_STORE))
      .data;
  },
  async searchUsers(search: string): Promise<Paginated<UserAccountView>> {
    return (
      await http.get<Paginated<UserAccountView>>('/users', {
        params: { search: search || undefined, pageSize: 20 },
      })
    ).data;
  },
  async assignments(userId: string, includeClosed: boolean): Promise<AccessAssignmentListView> {
    return (
      await http.get<AccessAssignmentListView>(`/users/${userId}/access-assignments`, {
        params: includeClosed ? { includeClosed: 'true' } : undefined,
      })
    ).data;
  },
  async grant(body: GrantAssignmentInput): Promise<AccessAssignmentRecordView> {
    return (await http.post<AccessAssignmentRecordView>('/access-assignments', body)).data;
  },
  async endAssignment(id: string, reason?: string): Promise<AccessAssignmentRecordView> {
    return (
      await http.post<AccessAssignmentRecordView>(`/access-assignments/${id}/end`, { reason })
    ).data;
  },
};
