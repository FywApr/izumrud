/**
 * URL тестовой БД. Защита от ошибки конфигурации: имя БД обязано оканчиваться на `_test`,
 * иначе тесты отказываются запускаться (они очищают таблицы).
 */
export function resolveTestDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const explicit = env.DATABASE_URL_TEST;
  let url: URL;
  if (explicit) {
    url = new URL(explicit);
  } else if (env.DATABASE_URL) {
    url = new URL(env.DATABASE_URL);
    url.pathname = `${url.pathname.replace(/^\//, '')}_test`;
  } else {
    throw new Error('Задайте DATABASE_URL_TEST (или DATABASE_URL) для интеграционных тестов');
  }
  const database = url.pathname.replace(/^\//, '');
  if (!/_test$/.test(database)) {
    throw new Error(`Тестовая БД должна оканчиваться на _test (получено: ${database})`);
  }
  return url.toString();
}
