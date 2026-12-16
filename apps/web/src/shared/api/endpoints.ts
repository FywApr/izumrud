import type {
  AccessTokenResponse,
  AuditLogView,
  ChangePasswordRequest,
  CurrentUser,
  LoginRequest,
  Paginated,
  RoleView,
} from '@izumrud/shared';
import { csrfHeaders, http } from './http';

export const authApi = {
  async login(body: LoginRequest): Promise<AccessTokenResponse> {
    return (await http.post<AccessTokenResponse>('/auth/login', body)).data;
  },
  async logout(): Promise<void> {
    await http.post('/auth/logout', undefined, { headers: csrfHeaders() });
  },
  async logoutAll(): Promise<void> {
    await http.post('/auth/logout-all');
  },
  async changePassword(body: ChangePasswordRequest): Promise<void> {
    await http.post('/auth/change-password', body);
  },
  async me(): Promise<CurrentUser> {
    return (await http.get<CurrentUser>('/auth/me')).data;
  },
};

export interface AuditLogQuery {
  page: number;
  pageSize: number;
  action?: string;
  entityType?: string;
}

export const auditApi = {
  async list(query: AuditLogQuery): Promise<Paginated<AuditLogView>> {
    const params = Object.fromEntries(
      Object.entries(query).filter(([, value]) => value !== undefined && value !== ''),
    );
    return (await http.get<Paginated<AuditLogView>>('/audit-logs', { params })).data;
  },
};

export const accessApi = {
  async roles(): Promise<RoleView[]> {
    return (await http.get<RoleView[]>('/access/roles')).data;
  },
};

export interface ReadinessStatus {
  status: string;
  details: Record<string, { status: string }>;
}

export const healthApi = {
  /** Readiness отдаёт 503 при недоступной зависимости — это тоже валидный ответ. */
  async ready(): Promise<ReadinessStatus> {
    const response = await http.get<ReadinessStatus>('/health/ready', {
      validateStatus: (s) => s === 200 || s === 503,
    });
    return response.data;
  },
};
