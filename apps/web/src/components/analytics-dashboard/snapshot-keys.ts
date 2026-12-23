export const snapshotKeys = {
  all: ['analytics-dashboard', 'snapshots'] as const,
  list: (q: object) => ['analytics-dashboard', 'snapshots', 'list', q] as const,
  one: (id: string) => ['analytics-dashboard', 'snapshots', 'one', id] as const,
};
