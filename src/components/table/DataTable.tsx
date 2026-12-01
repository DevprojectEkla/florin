import { useState, useMemo } from 'react';
import { TableHeader } from './TableHeader';
import { TableRow } from './TableRow';
import { ColGroup } from './ColGroup';
import { nextSortConfig, sortRows } from './sort';
import type { DataTableProps, SortConfig } from './types';

export function DataTable<T>({
  data,
  columns,
  visibleColumns,
  sortConfig: externalSortConfig,
  onSortChange,
  isLoading = false,
  emptyMessage = 'No data available',
  rowKey,
  onRowClick,
  className = '',
  selectable = false,
  selectedIds = new Set(),
  onSelectItem,
  onSelectAll,
  isAllSelected = false,
  isSomeSelected = false,
  presorted = false,
}: DataTableProps<T>) {
  // Internal sort state (if not controlled)
  const [internalSortConfig, setInternalSortConfig] = useState<SortConfig[]>([]);
  
  const sortConfig = externalSortConfig ?? internalSortConfig;
  const setSortConfig = onSortChange ?? setInternalSortConfig;

  // Filter visible columns
  const displayColumns = useMemo(() => {
    if (!visibleColumns) return columns;
    return columns.filter(col => visibleColumns.has(col.id));
  }, [columns, visibleColumns]);

  const handleSort = (columnId: string, addToExisting: boolean) =>
    setSortConfig(nextSortConfig(sortConfig, columnId, addToExisting));

  // Callers that already sorted (e.g. before paginating) skip the second pass
  const sortedData = useMemo(
    () => (presorted ? data : sortRows(data, columns, sortConfig)),
    [data, columns, sortConfig, presorted]
  );

  // Get row key
  const getRowKey = (row: T, index: number): string | number => {
    if (typeof rowKey === 'function') {
      return rowKey(row);
    }
    return row[rowKey] as any ?? index;
  };

  if (isLoading) {
    return (
      <div className={`bg-slate-800 rounded-xl border border-slate-700 ${className}`}>
        <div className="p-8 text-center text-slate-400">
          <div className="animate-pulse">Loading...</div>
        </div>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className={`bg-slate-800 rounded-xl border border-slate-700 ${className}`}>
        <div className="p-8 text-center text-slate-400">{emptyMessage}</div>
      </div>
    );
  }

  return (
    <div className={`bg-slate-800 rounded-xl border border-slate-700 overflow-hidden ${className}`}>
      <table className="w-full text-sm table-fixed">
        <ColGroup columns={displayColumns} selectable={selectable} />
        <TableHeader 
          columns={displayColumns} 
          sortConfig={sortConfig} 
          onSort={handleSort}
          selectable={selectable}
          isAllSelected={isAllSelected}
          isSomeSelected={isSomeSelected}
          onSelectAll={onSelectAll}
        />
        <tbody className="divide-y divide-slate-700/50">
          {sortedData.map((row, index) => {
            const key = getRowKey(row, index);
            return (
              <TableRow
                key={key}
                row={row}
                columns={displayColumns}
                onClick={onRowClick}
                selectable={selectable}
                isSelected={selectedIds.has(Number(key))}
                onSelectItem={() => onSelectItem?.(Number(key))}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
