import { PERMISSIONS } from '@izumrud/shared';
import { Navigate, type RouteObject } from 'react-router';
import { ApplicationShell } from '@/components/app/ApplicationShell';
import type { RouteHandle } from '@/components/app/Breadcrumbs';
import {
  RedirectIfAuthenticated,
  RequireAuth,
  RequirePermission,
} from '@/shared/auth/route-guards';
import { NotFoundPage, RouteErrorPage } from '@/pages/NotFoundPage';
import { lazyPage } from './lazy-page';
import { RouteSuspense } from './route-suspense';

const DashboardPage = lazyPage(() => import('@/pages/DashboardPage'), 'DashboardPage');
const LoginPage = lazyPage(() => import('@/pages/LoginPage'), 'LoginPage');
const ChangePasswordPage = lazyPage(
  () => import('@/pages/account/ChangePasswordPage'),
  'ChangePasswordPage',
);
const ChildCreatePage = lazyPage(
  () => import('@/pages/children/ChildCreatePage'),
  'ChildCreatePage',
);
const ChildDetailPage = lazyPage(
  () => import('@/pages/children/ChildDetailPage'),
  'ChildDetailPage',
);
const ChildrenListPage = lazyPage(
  () => import('@/pages/children/ChildrenListPage'),
  'ChildrenListPage',
);
const EnrollmentCreatePage = lazyPage(
  () => import('@/pages/enrollments/EnrollmentCreatePage'),
  'EnrollmentCreatePage',
);
const TariffDetailPage = lazyPage(
  () => import('@/pages/enrollments/TariffDetailPage'),
  'TariffDetailPage',
);
const TariffsPage = lazyPage(() => import('@/pages/enrollments/TariffsPage'), 'TariffsPage');
const ServiceRegistryPage = lazyPage(
  () => import('@/pages/enrollments/ServiceRegistryPage'),
  'ServiceRegistryPage',
);
const ServiceTransfersPage = lazyPage(
  () => import('@/pages/enrollments/ServiceTransfersPage'),
  'ServiceTransfersPage',
);
const GroupsPage = lazyPage(() => import('@/pages/groups/GroupsPage'), 'GroupsPage');
const GroupDetailPage = lazyPage(() => import('@/pages/groups/GroupDetailPage'), 'GroupDetailPage');
const HallPage = lazyPage(() => import('@/pages/groups/HallPage'), 'HallPage');
const SchedulePage = lazyPage(() => import('@/pages/schedule/SchedulePage'), 'SchedulePage');
const MyEarningsBasisPage = lazyPage(
  () => import('@/pages/payroll/attribution/MyEarningsBasisPage'),
  'MyEarningsBasisPage',
);
const MyPayslipsPage = lazyPage(
  () => import('@/pages/me/payslips/MyPayslipsPage'),
  'MyPayslipsPage',
);
const PayrollPage = lazyPage(() => import('@/pages/payroll/PayrollPage'), 'PayrollPage');
const RankApplicationPage = lazyPage(
  () => import('@/pages/ranks/RankApplicationPage'),
  'RankApplicationPage',
);
const RankNewPage = lazyPage(() => import('@/pages/ranks/RankNewPage'), 'RankNewPage');
const RanksListPage = lazyPage(() => import('@/pages/ranks/RanksListPage'), 'RanksListPage');
const SubstitutionsPage = lazyPage(
  () => import('@/pages/schedule/substitutions/SubstitutionsPage'),
  'SubstitutionsPage',
);
const AttendancePage = lazyPage(
  () => import('@/pages/attendance/AttendancePage'),
  'AttendancePage',
);
const TrialsPage = lazyPage(() => import('@/pages/trials/TrialsPage'), 'TrialsPage');
const ChargeDetailPage = lazyPage(
  () => import('@/pages/finance/ChargeDetailPage'),
  'ChargeDetailPage',
);
const FinancePage = lazyPage(() => import('@/pages/finance/FinancePage'), 'FinancePage');
const ServiceDetailPage = lazyPage(
  () => import('@/pages/services/ServiceDetailPage'),
  'ServiceDetailPage',
);
const RiskSettingsPage = lazyPage(
  () => import('@/pages/settings/RiskSettingsPage'),
  'RiskSettingsPage',
);
const WorkCalendarSettingsPage = lazyPage(
  () => import('@/pages/settings/WorkCalendarSettingsPage'),
  'WorkCalendarSettingsPage',
);
const TaskSettingsPage = lazyPage(
  () => import('@/pages/settings/TaskSettingsPage'),
  'TaskSettingsPage',
);
const WorkStatusesSettingsPage = lazyPage(
  () => import('@/pages/settings/WorkStatusesSettingsPage'),
  'WorkStatusesSettingsPage',
);
const LeaveReasonsSettingsPage = lazyPage(
  () => import('@/pages/settings/LeaveReasonsSettingsPage'),
  'LeaveReasonsSettingsPage',
);
const LeaveReasonsReportPage = lazyPage(
  () => import('@/pages/children/lifecycle/LeaveReasonsReportPage'),
  'LeaveReasonsReportPage',
);
const TemplatesSettingsPage = lazyPage(
  () => import('@/pages/settings/TemplatesSettingsPage'),
  'TemplatesSettingsPage',
);
const TaskDetailPage = lazyPage(() => import('@/pages/tasks/TaskDetailPage'), 'TaskDetailPage');
const TasksPage = lazyPage(() => import('@/pages/tasks/TasksPage'), 'TasksPage');
const ParentCreatePage = lazyPage(
  () => import('@/pages/parents/ParentCreatePage'),
  'ParentCreatePage',
);
const ParentDetailPage = lazyPage(
  () => import('@/pages/parents/ParentDetailPage'),
  'ParentDetailPage',
);
const ParentsListPage = lazyPage(
  () => import('@/pages/parents/ParentsListPage'),
  'ParentsListPage',
);
const BranchDetailPage = lazyPage(
  () => import('@/pages/branches/BranchDetailPage'),
  'BranchDetailPage',
);
const BranchesListPage = lazyPage(
  () => import('@/pages/branches/BranchesListPage'),
  'BranchesListPage',
);
const AcademyPage = lazyPage(() => import('@/pages/academy/AcademyPage'), 'AcademyPage');
const CoursePage = lazyPage(() => import('@/pages/academy/CoursePage'), 'CoursePage');
const MyAssignmentPage = lazyPage(
  () => import('@/pages/academy/MyAssignmentPage'),
  'MyAssignmentPage',
);
const LibraryPage = lazyPage(() => import('@/pages/library/LibraryPage'), 'LibraryPage');
const MaterialPage = lazyPage(() => import('@/pages/library/MaterialPage'), 'MaterialPage');
const TimesheetPage = lazyPage(() => import('@/pages/timesheet/TimesheetPage'), 'TimesheetPage');
const ChecklistsPage = lazyPage(
  () => import('@/pages/checklists/ChecklistsPage'),
  'ChecklistsPage',
);
const RunPage = lazyPage(() => import('@/pages/checklists/RunPage'), 'RunPage');
const TemplatePage = lazyPage(() => import('@/pages/checklists/TemplatePage'), 'TemplatePage');
const FranchiseCardPage = lazyPage(
  () => import('@/pages/franchise/FranchiseCardPage'),
  'FranchiseCardPage',
);
const FranchisePage = lazyPage(() => import('@/pages/franchise/FranchisePage'), 'FranchisePage');
const RegistrationPage = lazyPage(
  () => import('@/pages/franchise/RegistrationPage'),
  'RegistrationPage',
);
const AuditLogPage = lazyPage(() => import('@/pages/settings/AuditLogPage'), 'AuditLogPage');
const ProfileSettingsPage = lazyPage(
  () => import('@/pages/settings/ProfileSettingsPage'),
  'ProfileSettingsPage',
);
const ActTemplateEditor = lazyPage(
  () => import('@/components/franchise/fulfillment/ActTemplateEditor'),
  'ActTemplateEditor',
);
const RolesSettingsPage = lazyPage(
  () => import('@/pages/settings/RolesSettingsPage'),
  'RolesSettingsPage',
);
const SecuritySettingsPage = lazyPage(
  () => import('@/pages/settings/SecuritySettingsPage'),
  'SecuritySettingsPage',
);
const SettingsLayout = lazyPage(() => import('@/pages/settings/SettingsLayout'), 'SettingsLayout');
const ApiClientsPage = lazyPage(
  () => import('@/pages/settings/integrations/ApiClientsPage'),
  'ApiClientsPage',
);
const Bitrix24Page = lazyPage(
  () => import('@/pages/settings/integrations/bitrix24/Bitrix24Page'),
  'Bitrix24Page',
);
const QueuesPage = lazyPage(() => import('@/pages/settings/integrations/QueuesPage'), 'QueuesPage');
const RegistryPage = lazyPage(
  () => import('@/pages/settings/integrations/RegistryPage'),
  'RegistryPage',
);
const CrmBulkPage = lazyPage(
  () => import('@/pages/settings/integrations/CrmBulkPage'),
  'CrmBulkPage',
);
const CrmJournalPage = lazyPage(
  () => import('@/pages/settings/integrations/CrmJournalPage'),
  'CrmJournalPage',
);
const IntegrationsIndex = lazyPage(
  () => import('@/pages/settings/integrations/IntegrationsLayout'),
  'IntegrationsIndex',
);
const IntegrationsLayout = lazyPage(
  () => import('@/pages/settings/integrations/IntegrationsLayout'),
  'IntegrationsLayout',
);
const EmployeeDetailPage = lazyPage(
  () => import('@/pages/employees/EmployeeDetailPage'),
  'EmployeeDetailPage',
);
const EmployeesAnalyticsPage = lazyPage(
  () => import('@/pages/employees/EmployeesAnalyticsPage'),
  'EmployeesAnalyticsPage',
);
const EmployeesListPage = lazyPage(
  () => import('@/pages/employees/EmployeesListPage'),
  'EmployeesListPage',
);
const DepartmentsSettingsPage = lazyPage(
  () => import('@/pages/employees/settings/DirectorySettingsPage'),
  'DepartmentsSettingsPage',
);
const PositionsSettingsPage = lazyPage(
  () => import('@/pages/employees/settings/DirectorySettingsPage'),
  'PositionsSettingsPage',
);
const HrSettingsPage = lazyPage(
  () => import('@/pages/employees/settings/HrSettingsPage'),
  'HrSettingsPage',
);
const BranchAnalyticsPage = lazyPage(
  () => import('@/pages/analytics-dashboard/BranchAnalyticsPage'),
  'BranchAnalyticsPage',
);
const CapacityRankingPage = lazyPage(
  () => import('@/pages/analytics-dashboard/CapacityRankingPage'),
  'CapacityRankingPage',
);
const KpiDashboardPage = lazyPage(
  () => import('@/pages/analytics-dashboard/DashboardPage'),
  'DashboardPage',
);
const EmployeesAnalyticsDashboardPage = lazyPage(
  () => import('@/pages/analytics-dashboard/EmployeesAnalyticsDashboardPage'),
  'EmployeesAnalyticsDashboardPage',
);
const TrialsSalesPage = lazyPage(
  () => import('@/pages/analytics-dashboard/TrialsSalesPage'),
  'TrialsSalesPage',
);
const ClientWorkAnalyticsPage = lazyPage(
  () => import('@/pages/analytics/ClientWorkAnalyticsPage'),
  'ClientWorkAnalyticsPage',
);
const MyBasePage = lazyPage(() => import('@/pages/my-base/MyBasePage'), 'MyBasePage');
const CareSettingsPage = lazyPage(
  () => import('@/pages/my-base/CareSettingsPage'),
  'CareSettingsPage',
);
const CoachAnalyticsDetailPage = lazyPage(
  () => import('@/pages/analytics/CoachAnalyticsDetailPage'),
  'CoachAnalyticsDetailPage',
);
const CoachesAnalyticsPage = lazyPage(
  () => import('@/pages/analytics/CoachesAnalyticsPage'),
  'CoachesAnalyticsPage',
);
const MyCoachDashboardPage = lazyPage(
  () => import('@/pages/analytics/MyCoachDashboardPage'),
  'MyCoachDashboardPage',
);
const BaseReportPage = lazyPage(() => import('@/pages/reports/BaseReportPage'), 'BaseReportPage');
const ReportBuilderPage = lazyPage(
  () => import('@/pages/reports/ReportBuilderPage'),
  'ReportBuilderPage',
);
const ReportsPage = lazyPage(() => import('@/pages/reports/ReportsPage'), 'ReportsPage');
const ExpensesPage = lazyPage(() => import('@/pages/pnl/ExpensesPage'), 'ExpensesPage');
const PnlPage = lazyPage(() => import('@/pages/pnl/PnlPage'), 'PnlPage');

const RANKS_ANY = [
  PERMISSIONS.RANKS_APPLICATIONS_CREATE,
  PERMISSIONS.RANKS_APPLICATIONS_READ,
  PERMISSIONS.RANKS_APPLICATIONS_PROCESS,
] as const;

const crumb = (fn: RouteHandle['crumb']): RouteHandle => ({ crumb: fn });

const CHECKLISTS_ANY = [
  PERMISSIONS.CHECKLISTS_READ,
  PERMISSIONS.CHECKLISTS_TEMPLATES_MANAGE,
  PERMISSIONS.CHECKLISTS_EXECUTE,
  PERMISSIONS.STANDARDS_READ,
  PERMISSIONS.AUDITS_READ,
  PERMISSIONS.AUDITS_CONDUCT,
] as const;
const TEMPLATES_ANY = [
  PERMISSIONS.CHECKLISTS_READ,
  PERMISSIONS.CHECKLISTS_TEMPLATES_MANAGE,
  PERMISSIONS.CHECKLISTS_EXECUTE,
  PERMISSIONS.AUDITS_READ,
  PERMISSIONS.AUDITS_CONDUCT,
] as const;
const RUNS_ANY = [PERMISSIONS.CHECKLISTS_READ, PERMISSIONS.CHECKLISTS_EXECUTE] as const;
const AUDITS_ANY = [PERMISSIONS.AUDITS_READ, PERMISSIONS.AUDITS_CONDUCT] as const;

const ACADEMY_ANY = [
  PERMISSIONS.ACADEMY_READ,
  PERMISSIONS.ACADEMY_MANAGE,
  PERMISSIONS.ACADEMY_ASSIGN,
  PERMISSIONS.ACADEMY_ATTEST,
] as const;
const COURSE_ANY = [
  PERMISSIONS.ACADEMY_READ,
  PERMISSIONS.ACADEMY_MANAGE,
  PERMISSIONS.ACADEMY_ASSIGN,
] as const;
const TIMESHEET_ANY = [PERMISSIONS.TIMESHEET_SELF, PERMISSIONS.TIMESHEET_READ] as const;

const FRANCHISE_ANY = [
  PERMISSIONS.FRANCHISE_READ,
  PERMISSIONS.FRANCHISE_REGISTRATIONS_READ,
  PERMISSIONS.ROYALTY_READ,
  PERMISSIONS.FRANCHISE_NETWORK_READ,
] as const;

export const routes: RouteObject[] = [
  {
    path: '/login',
    element: (
      <RedirectIfAuthenticated>
        <RouteSuspense>
          <LoginPage />
        </RouteSuspense>
      </RedirectIfAuthenticated>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    element: <RequireAuth />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        path: 'account/password',
        element: (
          <RouteSuspense>
            <ChangePasswordPage />
          </RouteSuspense>
        ),
      },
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
                path: 'registry',
                element: (
                  <RequirePermission permission={PERMISSIONS.SERVICES_READ}>
                    <RequirePermission permission={PERMISSIONS.CHILDREN_READ}>
                      <ServiceRegistryPage />
                    </RequirePermission>
                  </RequirePermission>
                ),
                handle: crumb((m) => m.mop.registry.title),
              },
              {
                path: 'transfers',
                element: (
                  <RequirePermission permission={PERMISSIONS.SERVICES_READ}>
                    <RequirePermission permission={PERMISSIONS.CHILDREN_READ}>
                      <ServiceTransfersPage />
                    </RequirePermission>
                  </RequirePermission>
                ),
                handle: crumb((m) => m.home.transfers.title),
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
            path: 'franchise',
            handle: crumb((m) => m.nav.franchise),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission anyOf={FRANCHISE_ANY}>
                    <FranchisePage />
                  </RequirePermission>
                ),
              },
              {
                path: 'applications/new',
                element: (
                  <RequirePermission permission={PERMISSIONS.FRANCHISE_REGISTRATIONS_MANAGE}>
                    <RegistrationPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.fr.wizard.titleNew),
              },
              {
                path: 'applications/:id',
                element: (
                  <RequirePermission permission={PERMISSIONS.FRANCHISE_REGISTRATIONS_READ}>
                    <RegistrationPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.fr.wizard.title),
              },
              {
                path: ':id',
                element: (
                  <RequirePermission permission={PERMISSIONS.FRANCHISE_READ}>
                    <FranchiseCardPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.fr.card.title),
              },
            ],
          },
          {
            path: 'checklists',
            handle: crumb((m) => m.nav.checklists),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission anyOf={CHECKLISTS_ANY}>
                    <ChecklistsPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'templates/:id',
                element: (
                  <RequirePermission anyOf={TEMPLATES_ANY}>
                    <TemplatePage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.cl.template.crumb),
              },
              {
                path: 'runs/:id',
                element: (
                  <RequirePermission anyOf={RUNS_ANY}>
                    <RunPage kind="GENERAL" />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.cl.run.crumb),
              },
              {
                path: 'audits/:id',
                element: (
                  <RequirePermission anyOf={AUDITS_ANY}>
                    <RunPage kind="AUDIT" />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.cl.run.auditCrumb),
              },
            ],
          },
          {
            path: 'library',
            handle: crumb((m) => m.nav.library),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.LIBRARY_READ}>
                    <LibraryPage />
                  </RequirePermission>
                ),
              },
              {
                path: ':id',
                element: (
                  <RequirePermission permission={PERMISSIONS.LIBRARY_READ}>
                    <MaterialPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.lib.crumb),
              },
            ],
          },
          {
            path: 'academy',
            handle: crumb((m) => m.nav.academy),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission anyOf={ACADEMY_ANY}>
                    <AcademyPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'courses/:id',
                element: (
                  <RequirePermission anyOf={COURSE_ANY}>
                    <CoursePage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.acad.course.crumb),
              },
              {
                path: 'my/:id',
                element: (
                  <RequirePermission permission={PERMISSIONS.ACADEMY_READ}>
                    <MyAssignmentPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.acad.learn.crumb),
              },
            ],
          },
          {
            path: 'timesheet',
            element: (
              <RequirePermission anyOf={TIMESHEET_ANY}>
                <TimesheetPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.nav.timesheet),
          },
          {
            path: 'pnl',
            element: (
              <RequirePermission permission={PERMISSIONS.PNL_READ}>
                <PnlPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.pnl.title),
          },
          {
            path: 'expenses',
            element: (
              <RequirePermission permission={PERMISSIONS.EXPENSES_READ}>
                <ExpensesPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.exp.title),
          },
          {
            path: 'reports',
            handle: crumb((m) => m.rep.title),
            children: [
              {
                index: true,
                element: (
                  <RequirePermission permission={PERMISSIONS.ANALYTICS_REPORTS_READ}>
                    <ReportsPage />
                  </RequirePermission>
                ),
              },
              {
                path: 'base/:key',
                element: (
                  <RequirePermission permission={PERMISSIONS.ANALYTICS_REPORTS_READ}>
                    <BaseReportPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.rep.title),
              },
              {
                path: 'builder',
                element: (
                  <RequirePermission permission={PERMISSIONS.ANALYTICS_BUILDER_USE}>
                    <ReportBuilderPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.rep.builderTitle),
              },
            ],
          },
          {
            path: 'analytics/dashboard',
            element: (
              <RequirePermission permission={PERMISSIONS.ANALYTICS_KPI_READ}>
                <KpiDashboardPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.ad.nav.dashboard),
          },
          {
            path: 'analytics/capacity',
            element: (
              <RequirePermission permission={PERMISSIONS.ANALYTICS_KPI_READ}>
                <CapacityRankingPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.ad.nav.capacity),
          },
          {
            path: 'analytics/employees',
            element: (
              <RequirePermission permission={PERMISSIONS.ANALYTICS_EMPLOYEES_READ}>
                <EmployeesAnalyticsDashboardPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.ad.nav.employees),
          },
          {
            path: 'analytics/trials',
            element: (
              <RequirePermission permission={PERMISSIONS.TRIALS_ANALYTICS_READ}>
                <TrialsSalesPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.ad.nav.trials),
          },
          {
            path: 'analytics/branches/:id',
            element: (
              <RequirePermission permission={PERMISSIONS.ANALYTICS_KPI_READ}>
                <BranchAnalyticsPage />
              </RequirePermission>
            ),
            handle: crumb((m) => m.ad.branchPage.title),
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
                path: 'act-template',
                element: (
                  <RequirePermission permission={PERMISSIONS.FRANCHISE_FULFILLMENT_READ}>
                    <ActTemplateEditor />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.fg.act.tab),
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
                path: 'work-calendar',
                element: (
                  <RequirePermission permission={PERMISSIONS.TASKS_READ}>
                    <WorkCalendarSettingsPage />
                  </RequirePermission>
                ),
                handle: crumb((m) => m.wcal.tab),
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
                    path: 'bitrix24',
                    element: (
                      <RequirePermission permission={PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE}>
                        <Bitrix24Page />
                      </RequirePermission>
                    ),
                    handle: crumb((m) => m.bx.crumb),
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
                  {
                    path: 'registry',
                    element: (
                      <RequirePermission permission={PERMISSIONS.INTEGRATIONS_REGISTRY_READ}>
                        <RegistryPage />
                      </RequirePermission>
                    ),
                    handle: crumb((m) => m.reg.nav.registry),
                  },
                  {
                    path: 'queues',
                    element: (
                      <RequirePermission permission={PERMISSIONS.INTEGRATIONS_QUEUES_READ}>
                        <QueuesPage />
                      </RequirePermission>
                    ),
                    handle: crumb((m) => m.reg.nav.queues),
                  },
                  {
                    path: 'api-clients',
                    element: (
                      <RequirePermission permission={PERMISSIONS.API_CLIENTS_MANAGE}>
                        <ApiClientsPage />
                      </RequirePermission>
                    ),
                    handle: crumb((m) => m.reg.nav.apiClients),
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
