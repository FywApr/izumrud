import { describe, expect, it } from 'vitest';
import { Semaphore } from './semaphore.js';

describe('Semaphore', () => {
  it('не превышает лимит параллелизма и выполняет все задачи, в т.ч. при ошибках', async () => {
    const sem = new Semaphore(3);
    let running = 0;
    let peak = 0;
    const task = (i: number) =>
      sem.run(async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 5));
        running -= 1;
        if (i % 4 === 0) throw new Error('boom');
        return i;
      });
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => task(i)));
    expect(peak).toBe(3);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(15);
    expect(running).toBe(0);
    // после завершения слоты свободны
    expect(await sem.run(async () => 'ok')).toBe('ok');
  });
  it('лимит должен быть положительным целым', () => {
    expect(() => new Semaphore(0)).toThrow();
  });
});
