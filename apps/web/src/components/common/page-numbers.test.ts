import { describe, expect, it } from 'vitest';
import { pageNumbers } from './page-numbers';

describe('pageNumbers', () => {
  it('без многоточий для малого числа страниц', () => {
    expect(pageNumbers(1, 5)).toEqual([1, 2, 3, 4, 5]);
  });
  it('с многоточиями вокруг текущей страницы', () => {
    expect(pageNumbers(1, 29)).toEqual([1, 2, 3, 4, 5, 'gap', 29]);
    expect(pageNumbers(15, 29)).toEqual([1, 'gap', 14, 15, 16, 'gap', 29]);
    expect(pageNumbers(29, 29)).toEqual([1, 'gap', 25, 26, 27, 28, 29]);
  });
});
