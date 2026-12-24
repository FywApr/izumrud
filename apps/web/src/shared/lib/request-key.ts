/** Ключ повтора формы: повторная отправка не создаёт вторую операцию (сервер идемпотентен). */
export function newRequestKey(): string {
  return `k${crypto.randomUUID().replace(/-/g, '')}`;
}
