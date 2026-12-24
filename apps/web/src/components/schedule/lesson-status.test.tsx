import type { LessonDisplayStatus, LessonView } from '@izumrud/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LessonStatusBadge, LessonStatusHint } from './schedule-ui';

type HintLesson = Pick<LessonView, 'displayStatus' | 'attendance'>;

describe('Статусы занятия (ПО1)', () => {
  it.each<[LessonDisplayStatus, string]>([
    ['AWAITING_MARKS', 'Ожидает отметки'],
    ['NO_ROSTER', 'Нет записанных детей'],
    ['HELD', 'Проведено'],
  ])('бейдж %s показывает «%s»', (status, label) => {
    render(<LessonStatusBadge status={status} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('«Ожидает отметки»: объясняет, когда занятие станет проведённым, и показывает счётчик', () => {
    const lesson: HintLesson = {
      displayStatus: 'AWAITING_MARKS',
      attendance: { marked: 2, expected: 5 },
    };
    render(<LessonStatusHint lesson={lesson} />);
    expect(screen.getByTestId('lesson-status-hint')).toHaveTextContent(
      /станет «Проведено», когда будут отмечены все записанные дети.*\(2\/5\)/,
    );
  });

  it('«Нет записанных детей»: «Проведено» не выставляется', () => {
    render(<LessonStatusHint lesson={{ displayStatus: 'NO_ROSTER', attendance: null }} />);
    expect(screen.getByTestId('lesson-status-hint')).toHaveTextContent('никто не записан');
  });

  it('для остальных статусов подсказки нет', () => {
    const { container } = render(
      <LessonStatusHint
        lesson={{ displayStatus: 'HELD', attendance: { marked: 3, expected: 3 } }}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
