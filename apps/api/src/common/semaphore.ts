/**
 * Простой счётный семафор для ограничения параллелизма внутри процесса (например, числа одновременных
 * интерактивных транзакций отчётного движка — чтобы не исчерпывать пул соединений БД). FIFO, без таймаутов:
 * ожидание ограничено временем выполнения предыдущих задач.
 */
export class Semaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];

  constructor(readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('Semaphore: limit must be >= 1');
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiters.push(resolve));
    else this.active += 1;
    try {
      return await fn();
    } finally {
      const next = this.waiters.shift();
      if (next)
        next(); // слот передаётся ожидающему без уменьшения счётчика
      else this.active -= 1;
    }
  }
}
