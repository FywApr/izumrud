import type { FeatureDefinition } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { franchiseApi } from '@/shared/api/franchise-api';

export const franchiseKeys = {
  all: ['franchise'] as const,
  organizations: ['franchise', 'organizations'] as const,
  organization: (id: string) => ['franchise', 'organization', id] as const,
  orgPackage: (id: string) => ['franchise', 'organization', id, 'package'] as const,
  statusHistory: (id: string) => ['franchise', 'organization', id, 'status-history'] as const,
  applications: ['franchise', 'applications'] as const,
  application: (id: string) => ['franchise', 'application', id] as const,
  documents: (id: string) => ['franchise', 'application', id, 'documents'] as const,
  packages: ['franchise', 'packages'] as const,
  versions: (packageId: string) => ['franchise', 'package-versions', packageId] as const,
  featureCatalog: ['franchise', 'feature-catalog'] as const,
};

export function usePackages(enabled = true) {
  return useQuery({
    queryKey: franchiseKeys.packages,
    queryFn: () => franchiseApi.listPackages(),
    enabled,
  });
}

export function usePackageVersions(packageId: string | undefined) {
  return useQuery({
    queryKey: franchiseKeys.versions(packageId ?? ''),
    queryFn: () => franchiseApi.versions(packageId!),
    enabled: Boolean(packageId),
  });
}

export function useFeatureCatalog() {
  return useQuery<FeatureDefinition[]>({
    queryKey: franchiseKeys.featureCatalog,
    queryFn: () => franchiseApi.featureCatalog(),
    staleTime: 5 * 60_000,
  });
}

/** Подписи функций из каталога сервера (пока каталог не загружен — коды). */
export function useFeatureLabels(): (code: string) => string {
  const catalog = useFeatureCatalog();
  const map = new Map((catalog.data ?? []).map((f) => [f.code as string, f.label]));
  return (code) => map.get(code) ?? code;
}
