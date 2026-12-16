import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';

type Db = Prisma.TransactionClient | PrismaService;

/**
 * Защита закрытых и утверждённых периодов зарплаты (ТЗ 2.3.15: «изменение параметров действует
 * с выбранного периода и не пересчитывает закрытые месяцы»).
 *
 * Двойная защита (B8, M7):
 *  1) этот сервис: `isClosed(org, month)` — у организации есть период этого или более позднего месяца
 *     не в статусе DRAFT (на утверждении, утверждён, выплачен); все операции настроек вызывают
 *     `assertEditable` до записи;
 *  2) БД: функция `payroll_assert_period_open(organization_id, month)` (CREATE OR REPLACE в миграции
 *     payroll_core) вызывается триггерами на версиях условий/ставок/шаблонов/налогов, а для KPI-планов,
 *     разовых и корректировок — `payroll_assert_month_draft` (ровно этот месяц).
 */
@Injectable()
export class PayrollPeriodGuard {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Закрыт ли месяц для изменений настроек «с месяца»: существует период этого или более позднего
   * месяца, который уже не черновик.
   */
  async isClosed(organizationId: string, month: string, db?: Db): Promise<boolean> {
    const client = db ?? this.prisma;
    const found = await client.payrollPeriod.findFirst({
      where: {
        organizationId,
        month: { gte: new Date(`${month.slice(0, 7)}-01T00:00:00.000Z`) },
        status: { not: 'DRAFT' },
      },
      select: { id: true },
    });
    return found !== null;
  }

  /** `month` — первое число месяца `ГГГГ-ММ-01`, с которого вступает в силу изменение. */
  async assertEditable(organizationId: string, month: string, db?: Db): Promise<void> {
    if (await this.isClosed(organizationId, month, db)) {
      throw AppException.conflictCode(
        'PAYROLL_PERIOD_LOCKED',
        'Период зарплаты утверждён или закрыт: изменение с этого месяца невозможно, выберите более поздний месяц',
      );
    }
  }
}
