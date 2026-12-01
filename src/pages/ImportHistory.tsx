import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import Modal from '../components/ui/Modal';
import { getImportHistory, type ImportHistoryRow } from '../db/import-history';
import { importsFolderPath, readStoredFile } from '../lib/import-store';
import { decodeCsvBytes, readCsvTable, type CsvTable } from '../lib/csv-import';
import { parseStoredFile } from '../lib/stored-import';
import MonthSyncModal from '../components/import/MonthSyncModal';
import type { ParsedImport } from '../lib/ca-parser';

/** Rendering thousands of rows in a plain table is slow; the viewer is for inspection. */
const MAX_VIEW_ROWS = 3000;

export default function ImportHistory() {
  const { t } = useTranslation();
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['import-history'],
    queryFn: getImportHistory,
  });
  const [folder, setFolder] = useState('');
  const [viewing, setViewing] = useState<ImportHistoryRow | null>(null);
  const [syncing, setSyncing] = useState<{ parsed: ParsedImport; accountId: number } | null>(null);
  const [syncError, setSyncError] = useState('');

  /** Re-read the stored copy of a file and open the strict month-by-month sync on it. */
  async function startSync(r: ImportHistoryRow) {
    setSyncError('');
    try {
      const parsed = await parseStoredFile(await readStoredFile(r.stored_path!), r.filename);
      if (!parsed) throw new Error('parse');
      setSyncing({ parsed, accountId: r.account_id });
    } catch {
      setSyncError(t('import_history.read_error'));
    }
  }

  useEffect(() => {
    importsFolderPath().then(setFolder).catch(() => setFolder(''));
  }, []);

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-2">
        <h1 className="text-2xl font-bold text-slate-100">{t('import_history.title')}</h1>
        <Link to="/import" className="btn-ghost text-sm whitespace-nowrap">
          ← {t('import_history.back')}
        </Link>
      </div>
      <p className="text-slate-400 text-sm mb-1">{t('import_history.subtitle')}</p>
      {folder && (
        <p className="text-slate-500 text-xs mb-5 font-mono break-all">
          {t('import_history.folder')}: {folder}
        </p>
      )}

      {syncError && <p role="alert" className="text-red-400 text-sm mb-3">{syncError}</p>}

      {isLoading ? (
        <div className="text-slate-400 text-sm">{t('common.loading')}</div>
      ) : rows.length === 0 ? (
        <div className="card text-slate-400 text-sm">{t('import_history.empty')}</div>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-slate-700">
                <th className="px-3 py-2 font-medium">{t('import_history.col_date')}</th>
                <th className="px-3 py-2 font-medium">{t('import_history.col_file')}</th>
                <th className="px-3 py-2 font-medium">{t('import_history.col_account')}</th>
                <th className="px-3 py-2 font-medium">{t('import_history.col_period')}</th>
                <th className="px-3 py-2 font-medium text-right">{t('import_history.col_in_file')}</th>
                <th className="px-3 py-2 font-medium text-right">{t('import_history.col_added')}</th>
                <th className="px-3 py-2 font-medium text-right">{t('import_history.col_skipped')}</th>
                <th className="px-3 py-2 font-medium text-right">{t('import_history.col_in_app')}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const matches = r.rows_in_app === (r.rows_in_file ?? 0);
                return (
                  <tr key={r.id} className="border-b border-slate-700/50 last:border-0">
                    <td className="px-3 py-2 text-slate-400 whitespace-nowrap">
                      {r.imported_at.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="px-3 py-2 text-slate-200 max-w-[16rem] truncate" title={r.filename}>
                      {r.filename}
                    </td>
                    <td className="px-3 py-2 text-slate-400">{r.account_name}</td>
                    <td className="px-3 py-2 text-slate-400 whitespace-nowrap font-mono text-xs">
                      {r.tx_from ? `${r.tx_from} → ${r.tx_to}` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-300">{r.rows_in_file ?? 0}</td>
                    <td className="px-3 py-2 text-right text-green-400">{r.rows_imported ?? 0}</td>
                    <td className="px-3 py-2 text-right text-yellow-400">{r.rows_skipped ?? 0}</td>
                    <td
                      className={`px-3 py-2 text-right ${matches ? 'text-slate-300' : 'text-amber-400'}`}
                      title={matches ? undefined : t('import_history.in_app_differs')}
                    >
                      {r.rows_in_app}{!matches && ' ⚠'}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button
                        className="btn-ghost text-xs disabled:opacity-40"
                        disabled={!r.stored_path}
                        title={r.stored_path ? t('month_sync.button_hint') : t('import_history.no_copy')}
                        onClick={() => startSync(r)}
                      >
                        ⚖ {t('month_sync.button')}
                      </button>
                      <button
                        className="btn-ghost text-xs disabled:opacity-40"
                        disabled={!r.stored_path}
                        title={r.stored_path ? undefined : t('import_history.no_copy')}
                        onClick={() => setViewing(r)}
                      >
                        👁 {t('import_history.view')}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {syncing && (
        <MonthSyncModal
          open
          parsed={syncing.parsed}
          accountId={syncing.accountId}
          onClose={() => setSyncing(null)}
        />
      )}

      {viewing && <FileViewer batch={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

// ─── File viewer ─────────────────────────────────────────────────────────────

interface LoadedFile {
  rows: string[][];
  /**
   * Indexes of the lines that are transactions (the rest is header, preamble,
   * blank lines…). Null when the file could not be re-parsed.
   */
  txRows: Set<number> | null;
}

/** Re-run the import parser on the stored copy to learn which lines are transactions. */
async function findTransactionRows(
  bytes: Uint8Array,
  filename: string,
  table: CsvTable | null
): Promise<Set<number> | null> {
  const parsed = await parseStoredFile(bytes, filename, table ?? undefined);
  return parsed?.transactionRows ? new Set(parsed.transactionRows) : null;
}

async function loadRows(batch: ImportHistoryRow): Promise<LoadedFile> {
  const bytes = await readStoredFile(batch.stored_path!);
  if (/\.(csv|txt)$/i.test(batch.filename)) {
    const table = readCsvTable(decodeCsvBytes(bytes));
    return { rows: table.rows, txRows: await findTransactionRows(bytes, batch.filename, table) };
  }
  const wb = XLSX.read(bytes, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils
    .sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '' })
    .map((row) => row.map((cell) => String(cell ?? '')));
  return { rows, txRows: await findTransactionRows(bytes, batch.filename, null) };
}

function FileViewer({ batch, onClose }: { batch: ImportHistoryRow; onClose: () => void }) {
  const { t } = useTranslation();
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [onlyTransactions, setOnlyTransactions] = useState(true);

  useEffect(() => {
    let cancelled = false;
    loadRows(batch)
      .then((f) => { if (!cancelled) setFile(f); })
      .catch((e) => {
        if (import.meta.env.DEV) console.error('Viewer error:', e);
        if (!cancelled) setError(t('import_history.read_error'));
      });
    return () => { cancelled = true; };
  }, [batch, t]);

  const rows = file?.rows ?? null;
  const txRows = file?.txRows ?? null;
  const txCount = txRows?.size ?? batch.rows_in_file ?? 0;
  const expected = batch.rows_in_file ?? 0;

  const filtered = useMemo(() => {
    if (!rows) return [];
    const q = query.trim().toLowerCase();
    const list = rows
      .map((cells, line) => ({ cells, line }))
      .filter(({ cells, line }) => {
        if (onlyTransactions && txRows && !txRows.has(line)) return false;
        return !q || cells.some((c) => c.toLowerCase().includes(q));
      });
    return list.slice(0, MAX_VIEW_ROWS);
  }, [rows, query, onlyTransactions, txRows]);

  const columns = useMemo(
    () => filtered.reduce((max, r) => Math.max(max, r.cells.length), 0),
    [filtered]
  );

  return (
    <Modal open onClose={onClose} title={batch.filename} size="xl">
      <div className="space-y-3">
        <input
          className="input"
          placeholder={t('import_history.search')}
          aria-label={t('import_history.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {error && <p role="alert" className="text-red-400 text-sm">{error}</p>}
        {!rows && !error && <p className="text-slate-400 text-sm">{t('common.loading')}</p>}
        {rows && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <p
                className={txCount === expected ? 'text-green-400' : 'text-amber-400'}
                role="status"
              >
                {txCount === expected ? '✓ ' : '⚠ '}
                {t('import_history.tx_rows', { count: txCount, lines: rows.length })}
                {txCount !== expected && ` — ${t('import_history.tx_rows_expected', { count: expected })}`}
              </p>
              {txRows && (
                <label className="flex items-center gap-2 text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyTransactions}
                    onChange={(e) => setOnlyTransactions(e.target.checked)}
                  />
                  {t('import_history.only_transactions')}
                </label>
              )}
            </div>
            <p className="text-xs text-slate-500">
              {t('import_history.rows_shown', { shown: filtered.length, total: onlyTransactions && txRows ? txRows.size : rows.length })}
            </p>
            <div className="overflow-auto max-h-[60vh] border border-slate-700 rounded-lg">
              <table className="w-full text-xs font-mono">
                <tbody>
                  {filtered.map(({ cells, line }) => {
                    const isTx = !txRows || txRows.has(line);
                    return (
                      <tr
                        key={line}
                        className={`border-b border-slate-700/50 last:border-0 align-top ${
                          isTx ? '' : 'opacity-40'
                        }`}
                      >
                        <td className="px-2 py-1 text-slate-600 text-right select-none">{line + 1}</td>
                        {Array.from({ length: columns }, (_, c) => (
                          <td key={c} className="px-2 py-1 text-slate-300 whitespace-pre-wrap break-words">
                            {cells[c] ?? ''}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
