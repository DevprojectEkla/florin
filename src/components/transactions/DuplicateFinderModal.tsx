import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import { deleteTransactions } from '../../db/transactions';
import { normalizeLabel } from '../../lib/reconcile';
import type { TransactionWithCategory } from '../../db/transactions';

export interface DuplicateGroup {
  key: string;
  date: string;
  /** Signed amount in cents. */
  cents: number;
  /** Rows sharing the date and amount, oldest first. */
  rows: TransactionWithCategory[];
  /** Every row also has the same label: the likeliest duplicates. */
  sameLabel: boolean;
}

function signedCents(tx: { debit: number | null; credit: number | null }): number {
  return Math.round(((tx.credit ?? 0) - (tx.debit ?? 0)) * 100);
}

/**
 * Rows of one account with the same date and amount. Same label too means a
 * probable duplicate; a different label is only a lead. Two identical rows can
 * also be legitimate (two identical purchases the same day), which is why the
 * user always confirms.
 */
export function findDuplicateGroups(transactions: TransactionWithCategory[]): DuplicateGroup[] {
  const byKey = new Map<string, TransactionWithCategory[]>();
  for (const tx of transactions) {
    const key = `${tx.account_id}|${tx.date}|${signedCents(tx)}`;
    const list = byKey.get(key);
    if (list) list.push(tx);
    else byKey.set(key, [tx]);
  }

  const groups: DuplicateGroup[] = [];
  for (const [key, rows] of byKey) {
    if (rows.length < 2) continue;
    rows.sort((a, b) => a.id - b.id);
    const labels = new Set(rows.map((r) => normalizeLabel(r.label)));
    groups.push({
      key,
      date: rows[0].date,
      cents: signedCents(rows[0]),
      rows,
      sameLabel: labels.size === 1,
    });
  }
  // Probable duplicates first, then newest first
  groups.sort((a, b) =>
    a.sameLabel !== b.sameLabel ? (a.sameLabel ? -1 : 1) : a.date < b.date ? 1 : a.date > b.date ? -1 : 0
  );
  return groups;
}

/** Ids to delete to keep one row per identical label in every group. */
export function suggestedDeletions(groups: DuplicateGroup[]): number[] {
  const ids: number[] = [];
  for (const group of groups) {
    const seen = new Set<string>();
    for (const row of group.rows) {
      const label = normalizeLabel(row.label);
      if (seen.has(label)) ids.push(row.id);
      else seen.add(label);
    }
  }
  return ids;
}

export function DuplicateFinderModal({
  open,
  groups,
  onClose,
}: {
  open: boolean;
  groups: DuplicateGroup[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');

  // Forget stale ids once rows disappear (after a deletion or another import)
  useEffect(() => {
    const alive = new Set(groups.flatMap((g) => g.rows.map((r) => r.id)));
    setSelected((prev) => new Set([...prev].filter((id) => alive.has(id))));
  }, [groups]);

  const suggested = useMemo(() => suggestedDeletions(groups), [groups]);

  function toggle(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleDelete() {
    try {
      await deleteTransactions([...selected]);
      for (const key of ['transactions', 'aggregates', 'balance', 'import-history']) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      setSelected(new Set());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setConfirming(false);
    }
  }

  return (
    <>
      <Modal open={open} onClose={onClose} title={t('duplicates.title')} size="xl">
        <div className="space-y-3">
          <p className="text-sm text-slate-400">{t('duplicates.intro')}</p>

          {groups.length === 0 ? (
            <p className="text-sm text-green-400" role="status">✅ {t('duplicates.none')}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="btn-ghost text-xs"
                  onClick={() => setSelected(new Set(suggested))}
                  disabled={suggested.length === 0}
                >
                  {t('duplicates.select_suggested', { count: suggested.length })}
                </button>
                <button
                  className="btn-ghost text-xs"
                  onClick={() => setSelected(new Set())}
                  disabled={selected.size === 0}
                >
                  {t('duplicates.clear')}
                </button>
                <span className="text-xs text-slate-500 ml-auto">
                  {t('duplicates.groups', { count: groups.length })}
                </span>
              </div>

              {error && <p role="alert" className="text-red-400 text-sm">{error}</p>}

              <ul className="space-y-2 max-h-[55vh] overflow-y-auto pr-1">
                {groups.map((group) => (
                  <li key={group.key} className="rounded-lg border border-slate-700">
                    <div className="flex items-center justify-between gap-3 px-3 py-1.5 border-b border-slate-700/60 text-xs">
                      <span className="font-mono text-slate-400">{group.date}</span>
                      <span className={group.sameLabel ? 'text-amber-400' : 'text-slate-500'}>
                        {t(group.sameLabel ? 'duplicates.same_label' : 'duplicates.other_label')}
                      </span>
                      <span className={`font-mono ${group.cents < 0 ? 'amount-debit' : 'amount-credit'}`}>
                        {(group.cents / 100).toFixed(2)} €
                      </span>
                    </div>
                    <ul>
                      {group.rows.map((row) => (
                        <li key={row.id}>
                          <label className="flex items-center gap-3 px-3 py-1.5 text-xs cursor-pointer hover:bg-slate-700/30">
                            <input
                              type="checkbox"
                              checked={selected.has(row.id)}
                              onChange={() => toggle(row.id)}
                              aria-label={t('duplicates.delete_row')}
                            />
                            <span
                              className="flex-1 min-w-0 truncate text-slate-200"
                              title={row.label.replace(/\s+/g, ' ')}
                            >
                              {row.label.replace(/\s+/g, ' ')}
                            </span>
                            <span className="text-slate-500 whitespace-nowrap">
                              #{row.id}
                              {row.import_batch_id
                                ? ` · ${t('duplicates.import_n', { n: row.import_batch_id })}`
                                : ` · ${t('duplicates.manual')}`}
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>

              <div className="flex justify-end gap-3 pt-1">
                <button className="btn-ghost" onClick={onClose}>{t('common.close')}</button>
                <button
                  className="btn-primary disabled:opacity-40"
                  disabled={selected.size === 0}
                  onClick={() => setConfirming(true)}
                >
                  🗑 {t('duplicates.delete_selected', { count: selected.size })}
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirming}
        danger
        title={t('duplicates.confirm_title')}
        message={t('duplicates.confirm_message', { count: selected.size })}
        confirmLabel={t('duplicates.delete_selected', { count: selected.size })}
        onConfirm={handleDelete}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
