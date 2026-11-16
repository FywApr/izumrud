import { PERMISSIONS } from '@izumrud/shared';
import type { RouteObject } from 'react-router';
import { ApplicationShell } from '@/components/app/ApplicationShell';
import type { RouteHandle } from '@/components/app/Breadcrumbs';
import {
  RedirectIfAuthenticated,
  RequireAuth,
  RequirePermission,
} from '@/shared/auth/route-guards';
import { DashboardPage } from '@/pages/DashboardPage';
import { LoginPage } from '@/pages/LoginPage';
import { ModulePlaceholderPage } from '@/pages/ModulePlaceholderPage';
import { NotFoundPage, RouteErrorPage } from '@/pages/NotFoundPage';
import { AuditLogPage } from '@/pages/settings/AuditLogPage';
import { ProfileSettingsPage } from '@/pages/settings/ProfileSettingsPage';
import { RolesSettingsPage } from '@/pages/settings/RolesSettingsPage';
import { SecuritySettingsPage } from '@/pages/settings/SecuritySettingsPage';
import { SettingsLayout } from '@/pages/settings/SettingsLayout';

const crumb = (fn: RouteHandle['crumb']): RouteHandle => ({ crumb: fn });

export const routes: RouteObject[] = [
  {
    path: '/login',
    element: (
      <RedirectIfAuthenticated>
        <LoginPage />
      </RedirectIfAuthenticated>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    element: <RequireAuth />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        element: <ApplicationShell />,
        handle: crumb((m) => m.nav.home),
        children: [
          { index: true, element: <DashboardPage /> },
          {
            path: 'children',
            element: <ModulePlaceholderPage module="childrenParents" />,
            handle: crumb((m) => m.nav.childrenParents),
          },
          {
            path: 'enrollments',
            element: <ModulePlaceholderPage module="enrollments" />,
            handle: crumb((m) => m.nav.enrollments),
          },
          {
            path: 'branches',
            element: <ModulePlaceholderPage module="branches" />,
            handle: crumb((m) => m.nav.branches),
          },
          {
            path: 'groups',
            element: <ModulePlaceholderPage module="groupsHalls" />,
            handle: crumb((m) => m.nav.groupsHalls),
          },
          {
            path: 'settings',
            element: <SettingsLayout />,
            handle: crumb((m) => m.nav.settings),
            children: [
              { index: true, element: <ProfileSettingsPage /> },
              {
                path: 'security',
                element: <SecuritySettingsPage />,
                handle: crumb((m) => m.settings.security),
              },
              {
                path: 'roles',
                element: (
                  <RequirePermission permission={PERMISSIONS.ACCESS_READ}>
                    <RolesSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.settings.roles),
              },
              {
                path: 'audit',
                element: (
                  <RequirePermission permission={PERMISSIONS.AUDIT_READ}>
                    <AuditLogPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.settings.audit),
              },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
