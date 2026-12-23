import { Module } from '@nestjs/common';
import { LibraryModule } from '../library/library.module.js';
import { AcademySummaryService } from './academy-summary.service.js';
import { AcademyController } from './academy.controller.js';
import { AssignmentsService } from './assignments.service.js';
import { AttestationsService } from './attestations.service.js';
import { CertificatesService } from './certificates.service.js';
import { CoursesService } from './courses.service.js';

/** Академия (этап 7, пакет K; ТЗ 2.5.6, 2.5.12; ADR-072). Материалы — из единой библиотеки (`LibraryModule`). */
@Module({
  imports: [LibraryModule],
  controllers: [AcademyController],
  providers: [
    CoursesService,
    AssignmentsService,
    CertificatesService,
    AttestationsService,
    AcademySummaryService,
  ],
  exports: [AcademySummaryService],
})
export class AcademyModule {}
