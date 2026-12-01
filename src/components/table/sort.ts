import type { Column, SortConfig } from './types';

function cellValue<T>(column: Column<T>, row: T): unknown {
  return typeof column.accessor === 'function'
    ? column.accessor(row)
    : row[column.accessor as keyof T];
}

/**
 * Stable multi-column sort. Looks columns up in the full column list so a
 * column that is currently hidden can still drive the order.
 */
export function sortRows<T>(data: T[], columns: Column<T>[], sortConfig: SortConfig[]): T[] {
  const active = sortConfig
    .filter((c) => c.direction)
    .map((c) => ({ config: c, column: columns.find((col) => col.id === c.column) }))
    .filter((x): x is { config: SortConfig; column: Column<T> } => !!x.column);
  if (active.length === 0) return data;

  return [...data].sort((a, b) => {
    for (const { config, column } of active) {
      const aVal = cellValue(column, a);
      const bVal = cellValue(column, b);

      // Empty values always go last, whatever the direction
      if (aVal == null && bVal == null) continue;
      if (aVal == null) return 1;
      if (bVal == null) return -1;

      let comparison: number;
      if (typeof aVal === 'number' && typeof bVal === 'number') comparison = aVal - bVal;
      else comparison = String(aVal).localeCompare(String(bVal));

      if (comparison !== 0) return config.direction === 'asc' ? comparison : -comparison;
    }
    return 0;
  });
}

/** Next sort state after a click on a header (Shift adds to a multi-column sort). */
export function nextSortConfig(
  sortConfig: SortConfig[],
  columnId: string,
  addToExisting: boolean
): SortConfig[] {
  const existing = sortConfig.find((c) => c.column === columnId);
  const cycle = (d: SortConfig['direction'] | undefined): SortConfig['direction'] =>
    !d ? 'asc' : d === 'asc' ? 'desc' : null;

  if (addToExisting) {
    const direction = cycle(existing?.direction);
    if (!existing) return [...sortConfig, { column: columnId, direction: 'asc' }];
    return direction === null
      ? sortConfig.filter((c) => c.column !== columnId)
      : sortConfig.map((c) => (c.column === columnId ? { ...c, direction } : c));
  }

  const direction = cycle(existing?.direction);
  return direction === null ? [] : [{ column: columnId, direction }];
}
