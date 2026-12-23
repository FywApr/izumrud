import { LIBRARY_MATERIAL_KIND_LABELS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { ErrorState } from '@/components/common/ErrorState';
import { SearchInput } from '@/components/common/SearchInput';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { libraryApi } from '@/shared/api/library-api';
import { useMessages } from '@/shared/i18n';

export interface PickedMaterial {
  materialId: string;
  title: string;
  archived: boolean;
  version: number | null;
}

/** Выбор материалов из библиотеки: поиск по названию, добавление в курс. */
export function MaterialPicker({
  chosen,
  onAdd,
  onClose,
}: {
  chosen: string[];
  onAdd: (m: PickedMaterial) => void;
  onClose: () => void;
}) {
  const m = useMessages().acad.course;
  const close = useMessages().lib.categories.close;
  const [q, setQ] = useState('');
  const query = useQuery({
    queryKey: ['academy', 'material-picker', q],
    queryFn: () => libraryApi.listMaterials({ q: q || undefined, pageSize: 20 }),
  });
  const items = (query.data?.items ?? []).filter((x) => x.currentVersion);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{m.addMaterial}</DialogTitle>
          <DialogDescription>{m.materialsHint}</DialogDescription>
        </DialogHeader>
        <SearchInput
          value={q}
          onChange={setQ}
          placeholder={m.searchMaterial}
          label={m.searchMaterial}
        />
        {query.isError ? (
          <ErrorState
            title={m.pickerError}
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : query.isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">
            …
          </p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.pickerEmpty}</p>
        ) : (
          <ul className="divide-y rounded-lg border" aria-label={m.addMaterial}>
            {items.map((x) => {
              const added = chosen.includes(x.id);
              return (
                <li key={x.id} className="flex items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium break-words">{x.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {LIBRARY_MATERIAL_KIND_LABELS[x.kind]}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={added}
                    onClick={() =>
                      onAdd({
                        materialId: x.id,
                        title: x.title,
                        archived: x.archived,
                        version: x.currentVersion?.version ?? null,
                      })
                    }
                  >
                    {added ? null : <Plus aria-hidden />}
                    {added ? m.pickerAdded : m.pickerAdd}
                    <span className="sr-only"> {x.title}</span>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
