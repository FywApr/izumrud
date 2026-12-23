/**
 * Служебные идентификаторы (коды открытых вопросов Q-…, ADR-…, идентификаторы методик) не показываются
 * пользователю: их убирают из текстов, которые пришли с сервера, и из подписей.
 */
const CODE = String.raw`(?:Q-[A-Z]+(?:-[A-Z]+)*-\d+[a-z]?(?:[/…]\d+[a-z]?)*|ADR-\d+|royalty-base-v\d+)`;
const CODE_LIST = String.raw`${CODE}(?:\s*(?:[,;/…]|и)\s*${CODE})*`;

// Ведущие пробелы — максимум один (` ?`), а не `\s*`: без квадратичного перебора на длинных строках.
export function stripInternalCodes(text: string): string {
  return text
    .replace(new RegExp(String.raw` ?\(\s*${CODE_LIST}\s*\)`, 'g'), '')
    .replace(new RegExp(String.raw` ?[,;—-]? ?${CODE_LIST}`, 'g'), '')
    .replace(/\(\s*[,;\s]*\)/g, '')
    .replace(/\s+([.,;:)])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
