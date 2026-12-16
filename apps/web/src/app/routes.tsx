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
import { ChangePasswordPage } from '@/pages/account/ChangePasswordPage';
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
import { MyEarningsBasisPage } from '@/pages/payroll/attribution/MyEarningsBasisPage';
import { MyPayslipsPage } from '@/pages/me/payslips/MyPayslipsPage';
import { PayrollPage } from '@/pages/payroll/PayrollPage';
import { RankApplicationPage } from '@/pages/ranks/RankApplicationPage';
import { RankNewPage } from '@/pages/ranks/RankNewPage';
import { RanksListPage } from '@/pages/ranks/RanksListPage';
import { SubstitutionsPage } from '@/pages/schedule/substitutions/SubstitutionsPage';
import { AttendancePage } from '@/pages/attendance/AttendancePage';
import { TrialsPage } from '@/pages/trials/TrialsPage';
import { ChargeDetailPage } from '@/pages/finance/ChargeDetailPage';
import { FinancePage } from '@/pages/finance/FinancePage';
import { ServiceDetailPage } from '@/pages/services/ServiceDetailPage';
import { RiskSettingsPage } from '@/pages/settings/RiskSettingsPage';
import { TaskSettingsPage } from '@/pages/settings/TaskSettingsPage';
import { WorkStatusesSettingsPage } from '@/pages/settings/WorkStatusesSettingsPage';
import { LeaveReasonsSettingsPage } from '@/pages/settings/LeaveReasonsSettingsPage';
import { LeaveReasonsReportPage } from '@/pages/children/lifecycle/LeaveReasonsReportPage';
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
import { CrmBulkPage } from '@/pages/settings/integrations/CrmBulkPage';
import { CrmJournalPage } from '@/pages/settings/integrations/CrmJournalPage';
import {
  IntegrationsIndex,
  IntegrationsLayout,
} from '@/pages/settings/integrations/IntegrationsLayout';
import { EmployeeDetailPage } from '@/pages/employees/EmployeeDetailPage';
import { EmployeesAnalyticsPage } from '@/pages/employees/EmployeesAnalyticsPage';
import { EmployeesListPage } from '@/pages/employees/EmployeesListPage';
import {
  DepartmentsSettingsPage,
  PositionsSettingsPage,
} from '@/pages/employees/settings/DirectorySettingsPage';
import { HrSettingsPage } from '@/pages/employees/settings/HrSettingsPage';

import { ClientWorkAnalyticsPage } from '@/pages/analytics/ClientWorkAnalyticsPage';
import { MyBasePage } from '@/pages/my-base/MyBasePage';
import { CareSettingsPage } from '@/pages/my-base/CareSettingsPage';
import { CoachAnalyticsDetailPage } from '@/pages/analytics/CoachAnalyticsDetailPage';
import { CoachesAnalyticsPage } from '@/pages/analytics/CoachesAnalyticsPage';
import { MyCoachDashboardPage } from '@/pages/analytics/MyCoachDashboardPage';

const RANKS_ANY = [
  PERMISSIONS.RANKS_APPLICATIONS_CREATE,
  PERMISSIONS.RANKS_APPLICATIONS_READ,
  PERMISSIONS.RANKS_APPLICATIONS_PROCESS,
] as const;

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
      { path: 'account/password', element: <ChangePasswordPage /> },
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
            path: 'schedule/substitutions',
            element: (
              <RequirePermission
                anyOf={[
                  PERMISSIONS.SCHEDULE_SUBSTITUTIONS_MANAGE,
                  PERMISSIONS.SCHEDULE_SUBSTITUTIONS_APPROVE,
                  PERMISSIONS.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN,
                ]}
              >
                <SubstitutionsPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.subs.title),
          },
          {
            path: 'ranks',
            handle: crumb((m) => m.ranks.title),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission anyOf={RANKS_ANY}>
                    <RanksListPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'new',
                element: (
                  <RequirePermission permission={PERMISSIONS.RANKS_APPLICATIONS_CREATE}>
                    <RankNewPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.ranks.create),
              },
              {
                path: ':id',
                element: (
                  <RequirePermission anyOf={RANKS_ANY}>
                    <RankApplicationPage />
                  </RequirePermission>
                ),
              },
            ],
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
            path: 'payroll',
            element: (
              <RequirePermission
                anyOf={[
                  PERMISSIONS.PAYROLL_SETTINGS_READ,
                  PERMISSIONS.PAYROLL_ATTRIBUTION_READ,
                  PERMISSIONS.PAYROLL_READ,
                  PERMISSIONS.PAYROLL_CALCULATE,
                  PERMISSIONS.PAYROLL_APPROVE,
                  PERMISSIONS.PAYROLL_CORRECTIONS_MANAGE,
                ]}
              >
                <PayrollPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.nav.payroll),
          },
          {
            path: 'me/earnings-basis',
            element: (
              <RequirePermission permission={PERMISSIONS.PAYROLL_ATTRIBUTION_READ_OWN}>
                <MyEarningsBasisPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.nav.earningsBasis),
          },
          {
            path: 'me/coach-dashboard',
            element: (
              <RequirePermission
                anyOf={[PERMISSIONS.SCHEDULE_READ_OWN, PERMISSIONS.COACHES_ANALYTICS_READ]}
              >
                <MyCoachDashboardPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.nav.myCoachDashboard),
          },
          {
            path: 'me/payslips',
            handle: crumb((m) => m.nav.myPayslips),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.PAYROLL_READ_OWN}>
                    <MyPayslipsPage />
                  </RequirePermission>
                ),
              },
              {
                path: ':id',
                element: (
                  <RequirePermission permission={PERMISSIONS.PAYROLL_READ_OWN}>
                    <MyPayslipsPage />
                  </RequirePermission>
                ),
              },
            ],
          },
          {
            path: 'employees',
            handle: crumb((m) => m.nav.employees),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.EMPLOYEES_READ}>
                    <EmployeesListPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'analytics',
                element: (
                  <RequirePermission permission={PERMISSIONS.EMPLOYEES_ANALYTICS_READ}>
                    <EmployeesAnalyticsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.emp.analytics.title),
              },
              {
                path: ':id',
                element: (
                  <RequirePermission permission={PERMISSIONS.EMPLOYEES_READ}>
                    <EmployeeDetailPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.emp.card.title),
              },
            ],
          },
          {
            path: 'my-base',
            handle: crumb((m) => m.mb.title),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission
                    anyOf={[PERMISSIONS.CLIENT_WORK_MANAGE, PERMISSIONS.CLIENT_WORK_ANALYTICS_READ]}
                  >
                    <MyBasePage />
                  </RequirePermission>
                ),
              },
              {
                path: 'settings',
                element: (
                  <RequirePermission permission={PERMISSIONS.CLIENT_WORK_CONFIGURE}>
                    <CareSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.mb.settings.title),
              },
            ],
          },
          {
            path: 'analytics/client-work',
            element: (
              <RequirePermission
                anyOf={[PERMISSIONS.CLIENT_WORK_ANALYTICS_READ, PERMISSIONS.CLIENT_WORK_MANAGE]}
              >
                <ClientWorkAnalyticsPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.an.clientWork.title),
          },
          {
            path: 'analytics/leave-reasons',
            element: (
              <RequirePermission permission={PERMISSIONS.CLIENT_WORK_ANALYTICS_READ}>
                <LeaveReasonsReportPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.lc.report.title),
          },
          {
            path: 'coaches/analytics',
            handle: crumb((m) => m.an.coaches.title),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.COACHES_ANALYTICS_READ}>
                    <CoachesAnalyticsPage />
                  </RequirePermission>
                ),
              },
              {
                path: ':coachId',
                element: (
                  <RequirePermission permission={PERMISSIONS.COACHES_ANALYTICS_READ}>
                    <CoachAnalyticsDetailPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.an.coaches.detailTitle),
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
                path: 'leave-reasons',
                element: (
                  <RequirePermission permission={PERMISSIONS.CLIENT_WORK_CONFIGURE}>
                    <LeaveReasonsSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.lc.dictionary.tab),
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
                path: 'departments',
                element: (
                  <RequirePermission permission={PERMISSIONS.EMPLOYEES_READ}>
                    <DepartmentsSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.emp.settings.departmentsTab),
              },
              {
                path: 'positions',
                element: (
                  <RequirePermission permission={PERMISSIONS.EMPLOYEES_READ}>
                    <PositionsSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.emp.settings.positionsTab),
              },
              {
                path: 'hr',
                element: (
                  <RequirePermission permission={PERMISSIONS.EMPLOYEES_READ}>
                    <HrSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.emp.settings.hrTab),
              },
              {
                path: 'integrations',
                element: <IntegrationsLayout />,
                handle: crumb((m) => m.crm.tab),
                children: [
                  { index: true, element: <IntegrationsIndex /> },
                  {
                    path: 'log',
                    element: (
                      <RequirePermission permission={PERMISSIONS.INTEGRATIONS_CRM_LOG_READ}>
                        <CrmJournalPage />
                      </RequirePermission>
                    ),
                    handle: crumb((m) => m.crm.nav.journal),
                  },
                  {
                    path: 'bulk',
                    element: (
                      <RequirePermission permission={PERMISSIONS.CLIENT_WORK_BULK_REMINDERS}>
                        <CrmBulkPage />
                      </RequirePermission>
                    ),
                    handle: crumb((m) => m.crm.nav.bulk),
                  },
                ],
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
