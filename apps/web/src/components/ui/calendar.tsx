import * as React from 'react';
import { cn } from 'cn';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { DayPicker } from 'react-day-picker';
import { ru } from 'date-fns/locale/ru';

type CalendarProps = React.ComponentProps<typeof DayPicker>;

/** Календарь (react-day-picker) с русской локалью; стили — токены дизайн-системы. */
function Calendar({ className, classNames, showOutsideDays = true, ...props }: CalendarProps) {
  return (
    <DayPicker
      locale={ru}
      showOutsideDays={showOutsideDays}
      className={cn('p-1', className)}
      classNames={{
        root: 'w-fit',
        months: 'relative flex flex-col gap-3',
        month: 'flex flex-col gap-3',
        month_caption: 'flex h-9 items-center justify-center px-9',
        caption_label: 'inline-block text-sm font-medium first-letter:uppercase',
        dropdowns: 'flex items-center justify-center gap-1.5 text-sm font-medium',
        dropdown_root:
          'relative inline-flex items-center rounded-md border border-input px-2 py-1 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1 [&>span]:capitalize',
        dropdown: 'absolute inset-0 cursor-pointer opacity-0',
        nav: 'absolute inset-x-0 top-0 flex h-9 items-center justify-between',
        button_previous:
          'inline-flex size-9 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40',
        button_next:
          'inline-flex size-9 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40',
        month_grid: 'w-full border-collapse [&_tbody]:block [&_thead]:block',
        weekdays: 'flex',
        weekday:
          'flex h-7 w-9 items-center justify-center text-center text-xs font-normal text-muted-foreground',
        week: 'mt-1 flex w-full',
        day: 'size-9 p-0 text-center text-sm',
        day_button:
          'inline-flex size-9 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-selected:bg-primary aria-selected:text-primary-foreground aria-selected:hover:bg-primary',
        today: 'font-semibold text-primary',
        outside: 'text-muted-foreground opacity-60',
        disabled: 'pointer-events-none opacity-30',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation, className: c }) =>
          orientation === 'left' ? (
            <ChevronLeft className={cn('size-4', c)} />
          ) : orientation === 'right' ? (
            <ChevronRight className={cn('size-4', c)} />
          ) : (
            <ChevronDown className={cn('size-3.5', c)} />
          ),
      }}
      {...props}
    />
  );
}

export { Calendar };
