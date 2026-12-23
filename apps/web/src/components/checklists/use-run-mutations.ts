import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  checklistsApi,
  type AnswerInput,
  type FileUploadInput,
  type RunAnswerView,
  type RunKind,
} from '@/shared/api/checklists-api';
import { answerPayload, checklistKeys } from './checklist-utils';

/**
 * Изменения прохождения: ответ на пункт, файлы. Любое изменение обновляет прохождение запросом с сервера
 * (сервер — источник истины: статус пункта, факты и обязательность считает он).
 */
export function useRunMutations(kind: RunKind, runId: string, onChanged?: () => void) {
  const qc = useQueryClient();
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: checklistKeys.run(kind, runId) });
    onChanged?.();
  };
  const saveAnswer = useMutation({
    mutationFn: (v: {
      itemId: string;
      current: RunAnswerView | null;
      patch: Partial<AnswerInput>;
    }) => checklistsApi.setAnswer(kind, runId, v.itemId, answerPayload(v.current, v.patch)),
    onSuccess: refresh,
  });
  const upload = useMutation({
    mutationFn: (input: FileUploadInput) => checklistsApi.uploadFile(kind, runId, input),
    onSuccess: refresh,
  });
  const removeFile = useMutation({
    mutationFn: (fileId: string) => checklistsApi.removeFile(kind, runId, fileId),
    onSuccess: refresh,
  });
  return { saveAnswer, upload, removeFile, refresh };
}
