import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { today } from '../finance/finance-core.js';
import { RiskEvaluatorService } from './risk-evaluator.service.js';

const BATCH = 500;

/**
 * Ежедневный снимок причин риска закреплённых детей (ТЗ 2.4.3 «устранённые риски»; B7). Оцениваются
 * дети с действующим закреплением за администратором; в снимок пишутся только коды причин (без
 * сумм, номеров задач и иных деталей). Пустой массив — ребёнок оценён, риска нет. Идемпотентно:
 * повторный запуск за дату перезаписывает строки (PK child_id + date).
 */
@Injectable()
export class RiskSnapshotsService {
  private readonly logger = new Logger(RiskSnapshotsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly evaluator: RiskEvaluatorService,
  ) {}

  async run(date = today(), now = new Date()) {
    const orgs = await this.prisma.childResponsibleAdmin.findMany({
      where: { validTo: null },
      select: { organizationId: true },
      distinct: ['organizationId'],
    });
    let written = 0;
    for (const { organizationId } of orgs)
      written += await this.runOrganization(organizationId, date, now);
    this.logger.log(`Снимки риска за ${date}: записано ${written}`);
    return { date, written };
  }

  async runOrganization(organizationId: string, date: string, now = new Date()): Promise<number> {
    const assigned = await this.prisma.childResponsibleAdmin.findMany({
      where: { organizationId, validTo: null },
      select: { childId: true },
      distinct: ['childId'],
    });
    const ids = assigned.map((a) => a.childId);
    let written = 0;
    for (let i = 0; i < ids.length; i += BATCH) {
      const part = ids.slice(i, i + BATCH);
      const evaluated = await this.evaluator.evaluate(organizationId, part, { now });
      if (evaluated.size === 0) continue;
      const values = [...evaluated.entries()].map(
        ([childId, reasons]) =>
          Prisma.sql`(${childId}::uuid, ${date}::date, ${organizationId}::uuid, ${reasons.map((r) => r.reason)}::text[])`,
      );
      await this.prisma.$executeRaw`
        INSERT INTO child_risk_snapshots (child_id, date, organization_id, reasons)
        VALUES ${Prisma.join(values)}
        ON CONFLICT (child_id, date) DO UPDATE SET reasons = EXCLUDED.reasons`;
      written += values.length;
    }
    return written;
  }
}
