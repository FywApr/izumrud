import { PERMISSIONS } from '@izumrud/shared';
import { Navigate, type RouteObject } from 'react-router';
import { ApplicationShell } from '@/components/app/ApplicationShell';
import type { RouteHandle } from '@/components/app/Breadcrumbs';
import {
  RedirectIfAuthenticated,
  RequireAuth,
  RequirePermission,
} from '@/shared/auth/route-guards';
import { DashboardPage } from '@/pages/DashboardPage';
import { LoginPage } from '@/pages/LoginPage';
import { ChildCreatePage } from '@/pages/children/ChildCreatePage';
import { ChildDetailPage } from '@/pages/children/ChildDetailPage';
import { ChildrenListPage } from '@/pages/children/ChildrenListPage';
import { EnrollmentCreatePage } from '@/pages/enrollments/EnrollmentCreatePage';
import { TariffDetailPage } from '@/pages/enrollments/TariffDetailPage';
import { TariffsPage } from '@/pages/enrollments/TariffsPage';
import { GroupsPage } from '@/pages/groups/GroupsPage';
import { GroupDetailPage } from '@/pages/groups/GroupDetailPage';
import { HallPage } from '@/pages/groups/HallPage';
import { SchedulePage } from '@/pages/schedule/SchedulePage';
import { AttendancePage } from '@/pages/attendance/AttendancePage';
import { TrialsPage } from '@/pages/trials/TrialsPage';
import { ChargeDetailPage } from '@/pages/finance/ChargeDetailPage';
import { FinancePage } from '@/pages/finance/FinancePage';
import { ServiceDetailPage } from '@/pages/services/ServiceDetailPage';
import { RiskSettingsPage } from '@/pages/settings/RiskSettingsPage';
import { TaskSettingsPage } from '@/pages/settings/TaskSettingsPage';
import { WorkStatusesSettingsPage } from '@/pages/settings/WorkStatusesSettingsPage';
import { TemplatesSettingsPage } from '@/pages/settings/TemplatesSettingsPage';
import { TaskDetailPage } from '@/pages/tasks/TaskDetailPage';
import { TasksPage } from '@/pages/tasks/TasksPage';
import { ParentCreatePage } from '@/pages/parents/ParentCreatePage';
import { ParentDetailPage } from '@/pages/parents/ParentDetailPage';
import { ParentsListPage } from '@/pages/parents/ParentsListPage';
import { NotFoundPage, RouteErrorPage } from '@/pages/NotFoundPage';
import { BranchDetailPage } from '@/pages/branches/BranchDetailPage';
import { BranchesListPage } from '@/pages/branches/BranchesListPage';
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
            handle: crumb((m) => m.cp.section.children),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.CHILDREN_READ}>
                    <ChildrenListPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'new',
                element: (
                  <RequirePermission permission={PERMISSIONS.CHILDREN_CREATE}>
                    <ChildCreatePage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.cp.create.title),
              },
              {
                path: ':id',
                element: (
                  <RequirePermission permission={PERMISSIONS.CHILDREN_READ}>
                    <ChildDetailPage />
                  </RequirePermission>
                ),
                handle: crumb(() => 'Карточка ребёнка'),
              },
            ],
          },
          {
            path: 'parents',
            handle: crumb((m) => m.cp.section.parents),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.PARENTS_READ}>
                    <ParentsListPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'new',
                element: (
                  <RequirePermission permission={PERMISSIONS.PARENTS_CREATE}>
                    <ParentCreatePage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.cp.parents.createTitle),
              },
              {
                path: ':id',
                element: (
                  <RequirePermission permission={PERMISSIONS.PARENTS_READ}>
                    <ParentDetailPage />
                  </RequirePermission>
                ),
                handle: crumb(() => 'Карточка родителя'),
              },
            ],
          },
          {
            path: 'enrollments',
            handle: crumb((m) => m.nav.enrollments),
            children: [
              { index: true, element: <Navigate to="tariffs" replace /> },
              {
                path: 'new',
                element: (
                  <RequirePermission permission={PERMISSIONS.SERVICES_ENROLL}>
                    <EnrollmentCreatePage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.en.form.title),
              },
              {
                path: 'tariffs',
                handle: crumb((m) => m.en.tariffs.title),
                children: [
                  {
                    index: true,
                    element: (
                      <RequirePermission permission={PERMISSIONS.TARIFFS_READ}>
                        <TariffsPage />
                      </RequirePermission>
                    ),
                  },
                  {
                    path: ':id',
                    element: (
                      <RequirePermission permission={PERMISSIONS.TARIFFS_READ}>
                        <TariffDetailPage />
                      </RequirePermission>
                    ),
                    handle: crumb(() => 'Карточка тарифа'),
                  },
                ],
              },
            ],
          },
          {
            path: 'tasks',
            handle: crumb((m) => m.care.tasks.title),
            children: [
              { index: true, element: <TasksPage /> },
              {
                path: ':id',
                element: <TaskDetailPage />,
                handle: crumb(() => 'Задача'),
              },
            ],
          },
          {
            path: 'services/:id',
            element: (
              <RequirePermission permission={PERMISSIONS.SERVICES_READ}>
                <ServiceDetailPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.en.detail.title),
          },
          {
            path: 'branches',
            handle: crumb((m) => m.nav.branches),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.BRANCHES_READ}>
                    <BranchesListPage />
                  </RequirePermission>
                ),
              },
              {
                path: ':id',
                element: (
                  <RequirePermission permission={PERMISSIONS.BRANCHES_READ}>
                    <BranchDetailPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.br.card.title),
              },
            ],
          },
          {
            path: 'groups',
            handle: crumb((m) => m.nav.groupsHalls),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.GROUPS_READ}>
                    <GroupsPage />
                  </RequirePermission>
                ),
              },
              {
                path: ':id',
                element: (
                  <RequirePermission
                    anyOf={[PERMISSIONS.GROUPS_READ, PERMISSIONS.SCHEDULE_READ_OWN]}
                  >
                    <GroupDetailPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.sch.groups.open),
              },
            ],
          },
          {
            path: 'halls/:id',
            element: (
              <RequirePermission anyOf={[PERMISSIONS.SCHEDULE_READ, PERMISSIONS.GROUPS_READ]}>
                <HallPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.sch.hall.title),
          },
          {
            path: 'schedule',
            element: (
              <RequirePermission anyOf={[PERMISSIONS.SCHEDULE_READ, PERMISSIONS.SCHEDULE_READ_OWN]}>
                <SchedulePage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.nav.schedule),
          },
          {
            path: 'attendance',
            element: (
              <RequirePermission
                anyOf={[
                  PERMISSIONS.ATTENDANCE_READ,
                  PERMISSIONS.ATTENDANCE_MARK,
                  PERMISSIONS.ATTENDANCE_MARK_OWN,
                ]}
              >
                <AttendancePage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.nav.attendance),
          },
          {
            path: 'trials',
            element: (
              <RequirePermission
                anyOf={[
                  PERMISSIONS.TRIALS_READ,
                  PERMISSIONS.TRIALS_FEEDBACK_OWN,
                  PERMISSIONS.TRIALS_ANALYTICS_READ,
                ]}
              >
                <TrialsPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.nav.trials),
          },
          {
            path: 'finance',
            handle: crumb((m) => m.nav.finance),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.FINANCE_READ}>
                    <FinancePage />
                  </RequirePermission>
                ),
              },
              {
                path: 'charges/:id',
                element: (
                  <RequirePermission permission={PERMISSIONS.FINANCE_CHARGES_READ}>
                    <ChargeDetailPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.fin.tabs.charges),
              },
            ],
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
                path: 'templates',
                element: (
                  <RequirePermission permission={PERMISSIONS.TEMPLATES_MANAGE}>
                    <TemplatesSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.settings.templates),
              },
              {
                path: 'work-statuses',
                element: (
                  <RequirePermission permission={PERMISSIONS.CHILDREN_READ}>
                    <WorkStatusesSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.care.workStatuses.tab),
              },
              {
                path: 'risk',
                element: (
                  <RequirePermission permission={PERMISSIONS.CHILDREN_READ}>
                    <RiskSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.care.riskSettings.tab),
              },
              {
                path: 'task-settings',
                element: (
                  <RequirePermission permission={PERMISSIONS.TASKS_CONFIGURE}>
                    <TaskSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.care.taskSettings.tab),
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
