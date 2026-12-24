import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { AppConfig } from '../../config/app-config.service.js';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { MedicalService } from '../children-parents/medical/medical.service.js';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { RiskSnapshotsService } from '../analytics/risk-snapshots.service.js';
import { AttendanceService } from '../schedule/attendance.service.js';
import { LessonGeneratorService } from '../schedule/lesson-generator.service.js';
import { ScheduleModule } from '../schedule/schedule.module.js';
import { TrialsService } from '../schedule/trials.service.js';
import { AccountsService } from '../finance/accounts.service.js';
import { BankPaymentsService } from '../finance/bank/bank-payments.service.js';
import { AwaitingPaymentService } from '../finance/awaiting-payment.service.js';
import { ChargesService } from '../finance/charges.service.js';
import { PartialFirstMonthService } from '../finance/partial-first-month.service.js';
import { DebtorsService } from '../finance/debtors.service.js';
import { FinanceModule } from '../finance/finance.module.js';
import { DiscountRemindersService } from '../enrollments-services/discounts/discount-reminders.service.js';
import { FamilyDiscountService } from '../enrollments-services/discounts/family-discount.service.js';
import { EnrollmentsServicesModule } from '../enrollments-services/enrollments-services.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TasksService } from '../tasks/tasks.service.js';
import { CrmDispatcherService } from '../integrations/crm/crm-dispatcher.service.js';
import { FranchiseModule } from '../franchise/franchise.module.js';
import { ReportingJobsService } from '../franchise/reporting/reporting-jobs.service.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { ClientWorkEventsService } from '../children-parents/client-work/my-base/client-work-events.service.js';
import { MyBaseModule } from '../children-parents/client-work/my-base/my-base.module.js';

export const SCHEDULER_QUEUE = 'scheduler';
export const JOBS = {
  MEDICAL_REMINDERS: 'medical-reminders',
  TASK_DEADLINES: 'task-deadlines',
  /** ТЗ 2.1.20: продление горизонта занятий из регулярного шаблона. */
  LESSONS_GENERATE: 'lessons-generate',
  /** ТЗ 2.1.21: незаполненная посещаемость — задача тренеру, эскалация на следующий день. */
  ATTENDANCE_CONTROL: 'attendance-control',
  /** ТЗ 2.1.26: обратная связь после пробного — задача, 24 ч / 48 ч. */
  TRIAL_FEEDBACK_CONTROL: 'trial-feedback-control',
  /** ТЗ 2.2.4: начисления 1-го числа + ежечасный идемпотентный повтор (новые услуги, сбои). */
  FINANCE_ACCRUAL: 'finance-accrual',
  /** ТЗ 2.2.14: срезы задолженности на конец завершённых месяцев. */
  DEBT_SNAPSHOTS: 'debt-snapshots',
  /** ТЗ 2.2.13: задача на обещанную дату оплаты, автозакрытие после погашения. */
  PAYMENT_PROMISES: 'payment-promises',
  /** ТЗ 2.1.8, 2.2.12: обработка отчислений модулем «Финансы». */
  FINANCE_EXPULSIONS: 'finance-expulsions',
  /** ТЗ 2.2.20: опрос подключённых банковских адаптеров (сейчас адаптеров нет). */
  BANK_POLL: 'bank-poll',
  /** Замечания 1.5, Q-CF-07: «Пробное» → «Холодная база» через N дней без абонемента. */
  TRIAL_COLD_BASE: 'trial-cold-base',
  /** ТЗ 2.4.2, 2.4.3 (B7): ежедневный снимок причин риска закреплённых детей («устранённые риски»). */
  RISK_SNAPSHOTS: 'risk-snapshots',
  /** ТЗ 2.4.4, 2.4.5 (B12): события учёта → outbox CRM, отправка и автоповтор с backoff. */
  INTEGRATIONS_DISPATCH: 'integrations-dispatch',
  /** ТЗ 2.4.2 (B10): плановая забота и позитивные поводы «Моей базы» (идемпотентно, dedupe_key). */
  CLIENT_WORK_EVENTS: 'client-work-events',
  /** ТЗ 2.4.2 (B10): выполненный запрос в отдел учёта → «сообщить результат родителю». */
  CLIENT_WORK_FOLLOW_UPS: 'client-work-follow-ups',
  /** ТЗ 2.5.12, 2.5.18: отчёты франчайзи — создание, напоминания 3/1 день, SLA ГО, ограниченный режим (идемпотентно). */
  FRANCHISE_DEADLINES: 'franchise-deadlines',
  /** А1 (Q-FB17-09): напоминание продавцу о неоплаченных абонементах; выключено настройкой организации по умолчанию. */
  AWAITING_PAYMENT_REMINDERS: 'awaiting-payment-reminders',
  /** Ф2 (ADR-085): перерасчёт неполного первого месяца (после первого занятия / догоняющий для оплаты). */
  PARTIAL_FIRST_MONTH: 'partial-first-month',
  /** С4 (Доработки 17.12.2026): за 30 дней до окончания основания скидки/удостоверения — напоминание (идемпотентно). */
  DISCOUNT_BASIS_REMINDERS: 'discount-basis-reminders',
  /** С2: снятие «Семейной» скидки при потере основания — заявка со следующего месяца и задача (идемпотентно). */
  FAMILY_DISCOUNT_SWEEP: 'family-discount-sweep',
} as const;

/**
 * Регистрация повторяющихся заданий BullMQ (идемпотентно: `upsertJobScheduler` с постоянным
 * идентификатором — повторный старт не создаёт дублей расписания). Сами проверки идемпотентны
 * по ключам уведомлений, поэтому повторный запуск задания не дублирует уведомления.
 */
@Injectable()
export class SchedulerRegistrar implements OnApplicationBootstrap {
  private readonly logger = new Logger(SchedulerRegistrar.name);

  constructor(
    @InjectQueue(SCHEDULER_QUEUE) private readonly queue: Queue,
    private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap() {
    if (!this.config.get('JOBS_ENABLED')) return;
    try {
      // ТЗ 2.1.28: ежедневная проверка сроков медицинских допусков (08:00 по Алматы).
      await this.queue.upsertJobScheduler(
        JOBS.MEDICAL_REMINDERS,
        { pattern: '0 8 * * *', tz: 'Asia/Almaty' },
        { name: JOBS.MEDICAL_REMINDERS },
      );
      // ТЗ 2.1.29: сроки задач, напоминания и эскалация — каждые 15 минут.
      await this.queue.upsertJobScheduler(
        JOBS.TASK_DEADLINES,
        { every: 15 * 60_000 },
        { name: JOBS.TASK_DEADLINES },
      );
      await this.queue.upsertJobScheduler(
        JOBS.LESSONS_GENERATE,
        { pattern: '0 2 * * *', tz: 'Asia/Almaty' },
        { name: JOBS.LESSONS_GENERATE },
      );
      await this.queue.upsertJobScheduler(
        JOBS.ATTENDANCE_CONTROL,
        { every: 15 * 60_000 },
        { name: JOBS.ATTENDANCE_CONTROL },
      );
      await this.queue.upsertJobScheduler(
        JOBS.TRIAL_FEEDBACK_CONTROL,
        { every: 15 * 60_000 },
        { name: JOBS.TRIAL_FEEDBACK_CONTROL },
      );
      // ТЗ 2.2.4: 1-го числа в 00:05 по Алматы; ежечасный повтор не создаёт дублей (source_key).
      await this.queue.upsertJobScheduler(
        `${JOBS.FINANCE_ACCRUAL}-monthly`,
        { pattern: '5 0 1 * *', tz: 'Asia/Almaty' },
        { name: JOBS.FINANCE_ACCRUAL },
      );
      await this.queue.upsertJobScheduler(
        JOBS.FINANCE_ACCRUAL,
        { pattern: '15 * * * *', tz: 'Asia/Almaty' },
        { name: JOBS.FINANCE_ACCRUAL },
      );
      await this.queue.upsertJobScheduler(
        JOBS.DEBT_SNAPSHOTS,
        { pattern: '30 0 * * *', tz: 'Asia/Almaty' },
        { name: JOBS.DEBT_SNAPSHOTS },
      );
      await this.queue.upsertJobScheduler(
        JOBS.PAYMENT_PROMISES,
        { every: 60 * 60_000 },
        { name: JOBS.PAYMENT_PROMISES },
      );
      await this.queue.upsertJobScheduler(
        JOBS.FINANCE_EXPULSIONS,
        { every: 15 * 60_000 },
        { name: JOBS.FINANCE_EXPULSIONS },
      );
      await this.queue.upsertJobScheduler(
        JOBS.BANK_POLL,
        { every: 15 * 60_000 },
        { name: JOBS.BANK_POLL },
      );
      await this.queue.upsertJobScheduler(
        JOBS.TRIAL_COLD_BASE,
        { pattern: '20 1 * * *', tz: 'Asia/Almaty' },
        { name: JOBS.TRIAL_COLD_BASE },
      );
      // 23:30 по Алматы: состояние дня (оплаты, посещаемость, задачи) к концу суток.
      await this.queue.upsertJobScheduler(
        JOBS.RISK_SNAPSHOTS,
        { pattern: '30 23 * * *', tz: 'Asia/Almaty' },
        { name: JOBS.RISK_SNAPSHOTS },
      );
      await this.queue.upsertJobScheduler(
        JOBS.INTEGRATIONS_DISPATCH,
        { every: 60_000 },
        { name: JOBS.INTEGRATIONS_DISPATCH },
      );
      // 06:00 по Алматы: события дня готовы к началу работы администраторов.
      await this.queue.upsertJobScheduler(
        JOBS.CLIENT_WORK_EVENTS,
        { pattern: '0 6 * * *', tz: 'Asia/Almaty' },
        { name: JOBS.CLIENT_WORK_EVENTS },
      );
      await this.queue.upsertJobScheduler(
        JOBS.CLIENT_WORK_FOLLOW_UPS,
        { every: 15 * 60_000 },
        { name: JOBS.CLIENT_WORK_FOLLOW_UPS },
      );
      await this.queue.upsertJobScheduler(
        JOBS.FRANCHISE_DEADLINES,
        { pattern: '10 * * * *', tz: 'Asia/Almaty' },
        { name: JOBS.FRANCHISE_DEADLINES },
      );
      await this.queue.upsertJobScheduler(
        JOBS.AWAITING_PAYMENT_REMINDERS,
        { every: 15 * 60_000 },
        { name: JOBS.AWAITING_PAYMENT_REMINDERS },
      );
      await this.queue.upsertJobScheduler(
        JOBS.PARTIAL_FIRST_MONTH,
        { pattern: '25 * * * *', tz: 'Asia/Almaty' },
        { name: JOBS.PARTIAL_FIRST_MONTH },
      );
      // 07:00 по Алматы: напоминания о сроке основания скидки к началу рабочего дня.
      await this.queue.upsertJobScheduler(
        JOBS.DISCOUNT_BASIS_REMINDERS,
        { pattern: '0 7 * * *', tz: 'Asia/Almaty' },
        { name: JOBS.DISCOUNT_BASIS_REMINDERS },
      );
      await this.queue.upsertJobScheduler(
        JOBS.FAMILY_DISCOUNT_SWEEP,
        { pattern: '40 * * * *', tz: 'Asia/Almaty' },
        { name: JOBS.FAMILY_DISCOUNT_SWEEP },
      );
      await this.queue.add(JOBS.FINANCE_ACCRUAL, {}, { removeOnComplete: 100, removeOnFail: 100 });
      await this.queue.add(JOBS.DEBT_SNAPSHOTS, {}, { removeOnComplete: 100, removeOnFail: 100 });
      // Первый запуск после старта: календарь формируется, не дожидаясь ночи (идемпотентно).
      await this.queue.add(JOBS.LESSONS_GENERATE, {}, { removeOnComplete: 100, removeOnFail: 100 });
    } catch (error) {
      // Недоступность Redis не должна ронять API; состояние видно в /health/ready.
      this.logger.warn({ err: error }, 'Не удалось зарегистрировать фоновые задания');
    }
  }
}

@Processor(SCHEDULER_QUEUE, { concurrency: 1 })
export class SchedulerProcessor extends WorkerHost {
  constructor(
    private readonly medical: MedicalService,
    private readonly tasks: TasksService,
    private readonly generator: LessonGeneratorService,
    private readonly attendance: AttendanceService,
    private readonly trials: TrialsService,
    private readonly charges: ChargesService,
    private readonly debtors: DebtorsService,
    private readonly accounts: AccountsService,
    private readonly bank: BankPaymentsService,
    private readonly riskSnapshots: RiskSnapshotsService,
    private readonly crm: CrmDispatcherService,
    private readonly clientWorkEvents: ClientWorkEventsService,
    private readonly franchiseReporting: ReportingJobsService,
    private readonly awaiting: AwaitingPaymentService,
    private readonly partialFirst: PartialFirstMonthService,
    private readonly discountReminders: DiscountRemindersService,
    private readonly familyDiscount: FamilyDiscountService,
  ) {
    super();
  }

  async process(job: Job) {
    switch (job.name) {
      case JOBS.MEDICAL_REMINDERS:
        return this.medical.runReminders();
      case JOBS.TASK_DEADLINES:
        return this.tasks.runDeadlines();
      case JOBS.LESSONS_GENERATE:
        return this.generator.extendHorizon();
      case JOBS.ATTENDANCE_CONTROL:
        return this.attendance.runControl();
      case JOBS.TRIAL_FEEDBACK_CONTROL:
        return this.trials.runControl();
      case JOBS.FINANCE_ACCRUAL:
        return this.charges.runAccrual();
      case JOBS.DEBT_SNAPSHOTS:
        return this.debtors.runSnapshots();
      case JOBS.PAYMENT_PROMISES:
        return this.debtors.runPromises();
      case JOBS.FINANCE_EXPULSIONS:
        return this.accounts.processExpulsions();
      case JOBS.TRIAL_COLD_BASE:
        return this.trials.runColdBase();
      case JOBS.BANK_POLL:
        return this.bank.poll();
      case JOBS.RISK_SNAPSHOTS:
        return this.riskSnapshots.run();
      case JOBS.INTEGRATIONS_DISPATCH:
        return this.crm.run();
      case JOBS.CLIENT_WORK_EVENTS:
        return this.clientWorkEvents.runAll();
      case JOBS.CLIENT_WORK_FOLLOW_UPS:
        return this.clientWorkEvents.generateFollowUps();
      case JOBS.FRANCHISE_DEADLINES:
        return this.franchiseReporting.runDeadlines();
      case JOBS.AWAITING_PAYMENT_REMINDERS:
        return this.awaiting.runReminders();
      case JOBS.PARTIAL_FIRST_MONTH:
        return this.partialFirst.runSweep();
      case JOBS.DISCOUNT_BASIS_REMINDERS:
        return this.discountReminders.run();
      case JOBS.FAMILY_DISCOUNT_SWEEP:
        return this.familyDiscount.process();
      default:
        return null;
    }
  }
}

const jobsEnabled = process.env.JOBS_ENABLED !== 'false' && process.env.JOBS_ENABLED !== '0';

@Module({
  imports: [
    BullModule.registerQueue({ name: SCHEDULER_QUEUE }),
    ChildrenParentsModule,
    TasksModule,
    ScheduleModule,
    FinanceModule,
    AnalyticsModule,
    IntegrationsModule,
    MyBaseModule,
    FranchiseModule,
    EnrollmentsServicesModule,
  ],
  // Воркер не поднимается, если фоновые задания выключены (интеграционные тесты).
  providers: jobsEnabled ? [SchedulerRegistrar, SchedulerProcessor] : [SchedulerRegistrar],
})
export class SchedulerModule {}
