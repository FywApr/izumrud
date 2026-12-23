-- Единый реестр интеграций (ТЗ 2.5.15): новые провайдеры. Только ADD VALUE (в отдельной миграции).
ALTER TYPE "integration_provider" ADD VALUE IF NOT EXISTS 'KASPI';
ALTER TYPE "integration_provider" ADD VALUE IF NOT EXISTS 'HALYK';
ALTER TYPE "integration_provider" ADD VALUE IF NOT EXISTS 'GOOGLE_DRIVE';
ALTER TYPE "integration_provider" ADD VALUE IF NOT EXISTS 'FRANCHISE_API';
