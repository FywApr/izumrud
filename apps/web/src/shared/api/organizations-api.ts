import type { AccessibleOrganizationView, PermissionCode } from '@izumrud/shared';
import { http } from './http';

/** Организации, в которых у пользователя есть разрешение (GET /organizations/accessible). */
export const organizationsApi = {
  async accessible(permission: PermissionCode): Promise<AccessibleOrganizationView[]> {
    return (
      await http.get<AccessibleOrganizationView[]>('/organizations/accessible', {
        params: { permission },
      })
    ).data;
  },
};
