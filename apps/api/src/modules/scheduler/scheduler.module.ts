import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { AppConfig } from '../../config/app-config.service.js';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { MedicalService } from '../children-parents/medical/medical.service.js';
import { AttendanceService } from '../schedule/attendance.service.js';
import { LessonGeneratorService } from '../schedule/lesson-generator.service.js';
import { ScheduleModule } from '../schedule/schedule.module.js';
import { TrialsService } from '../schedule/trials.service.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TasksService } from '../tasks/tasks.service.js';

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
  ],
  // Воркер не поднимается, если фоновые задания выключены (интеграционные тесты).
  providers: jobsEnabled ? [SchedulerRegistrar, SchedulerProcessor] : [SchedulerRegistrar],
})
export class SchedulerModule {}
