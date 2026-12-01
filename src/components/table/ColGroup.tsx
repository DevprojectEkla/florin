import type { Column } from './types';

/**
 * Shared column widths. The header and every virtualized row live in separate
 * <table> elements, so without fixed widths each one sizes its columns from
 * its own content and nothing lines up.
 */
export function ColGroup<T>({ columns, selectable }: { columns: Column<T>[]; selectable: boolean }) {
  return (
    <colgroup>
      {selectable && <col className="w-12" />}
      {columns.map((column) => (
        // A column without a width takes the remaining space
        <col key={column.id} className={column.width} />
      ))}
    </colgroup>
  );
}

export const alignClass = { left: 'text-left', center: 'text-center', right: 'text-right' } as const;
