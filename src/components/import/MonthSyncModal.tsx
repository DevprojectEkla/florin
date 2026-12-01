import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import { applyMonthSync, previewMonthSync } from '../../db/import';
import type { ParsedImport } from '../../lib/ca-parser';
import type { MonthPlan } from '../../lib/reconcile';

function amount(tx: { debit: number | null; credit: number | null }): string {
  return tx.debit ? `-${tx.debit.toFixed(2)}` : `+${(tx.credit ?? 0).toFixed(2)}`;
}

/**
 * Strict sync: the file is the source of truth, month by month. For each
 * month the app ends up with exactly the file's rows: true duplicates and rows
 * absent from the file are removed, missing rows are added, and identical rows
 * that the file itself lists several times are all kept.
 */
export default function MonthSyncModal({
  open,
  parsed,
  accountId,
  onClose,
}: {
  open: boolean;
  parsed: ParsedImport;
  accountId: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [plans, setPlans] = useState<MonthPlan[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await previewMonthSync(parsed, accountId);
      setPlans(result);
      // Months that differ are selected by default
      setSelected(new Set(result.filter((p) => !p.inSync).map((p) => p.month)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [parsed, accountId]);

  useEffect(() => {
    if (open) {
      setMessage('');
      setError('');
      setPlans(null);
      load();
    }
  }, [open, load]);

  const chosen = useMemo(() => (plans ?? []).filter((p) => selected.has(p.month)), [plans, selected]);
  const toRemove = chosen.reduce((n, p) => n + p.extras.length, 0);
  const toAdd = chosen.reduce((n, p) => n + p.toInsert.length, 0);

  function toggle(month: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(month)) next.delete(month);
      else next.add(month);
      return next;
    });
  }

  async function handleApply() {
    setConfirming(false);
    try {
      const result = await applyMonthSync(parsed, accountId, [...selected]);
      for (const key of ['transactions', 'aggregates', 'balance', 'import-history']) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      setMessage(t('month_sync.done', { removed: result.removed, added: result.imported }));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      <Modal open={open} onClose={onClose} title={t('month_sync.title')} size="xl">
        <div className="space-y-3">
          <p className="text-sm text-slate-400">
            {t('month_sync.intro', { file: parsed.filename, count: parsed.transactions.length })}
          </p>
          {error && <p role="alert" className="text-red-400 text-sm">{error}</p>}
          {message && <p role="status" className="text-green-400 text-sm">✅ {message}</p>}
          {!plans && !error && <p className="text-slate-400 text-sm">{t('common.loading')}</p>}

          {plans && (
            <>
              <div className="overflow-auto max-h-[50vh] border border-slate-700 rounded-lg">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500 border-b border-slate-700">
                      <th className="px-3 py-2 w-10" />
                      <th className="px-3 py-2 font-medium">{t('month_sync.col_month')}</th>
                      <th className="px-3 py-2 font-medium text-right">{t('month_sync.col_file')}</th>
                      <th className="px-3 py-2 font-medium text-right">{t('month_sync.col_app')}</th>
                      <th className="px-3 py-2 font-medium text-right">{t('month_sync.col_add')}</th>
                      <th className="px-3 py-2 font-medium text-right">{t('month_sync.col_remove')}</th>
                      <th className="px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {plans.map((p) => (
                      <MonthRow
                        key={p.month}
                        plan={p}
                        checked={selected.has(p.month)}
                        expanded={expanded === p.month}
                        onToggle={() => toggle(p.month)}
                        onExpand={() => setExpanded(expanded === p.month ? null : p.month)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                <span className="text-xs text-slate-500 mr-auto">
                  {t('month_sync.summary', { months: chosen.length, remove: toRemove, add: toAdd })}
                </span>
                <button className="btn-ghost" onClick={onClose}>{t('common.close')}</button>
                <button
                  className="btn-primary disabled:opacity-40"
                  disabled={chosen.length === 0 || (toRemove === 0 && toAdd === 0)}
                  onClick={() => setConfirming(true)}
                >
                  {t('month_sync.apply')}
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirming}
        danger={toRemove > 0}
        title={t('month_sync.confirm_title')}
        message={t('month_sync.confirm_message', { months: chosen.length, remove: toRemove, add: toAdd })}
        confirmLabel={t('month_sync.apply')}
        onConfirm={handleApply}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}

function MonthRow({
  plan, checked, expanded, onToggle, onExpand,
}: {
  plan: MonthPlan;
  checked: boolean;
  expanded: boolean;
  onToggle: () => void;
  onExpand: () => void;
}) {
  const { t } = useTranslation();
  const manual = plan.appCount - plan.fileCount - plan.extras.length + plan.toInsert.length;
  return (
    <>
      <tr className="border-b border-slate-700/50">
        <td className="px-3 py-2">
          <input
            type="checkbox"
            checked={checked}
            disabled={plan.inSync}
            onChange={onToggle}
            aria-label={plan.month}
          />
        </td>
        <td className="px-3 py-2 font-mono text-slate-200">
          {plan.month}
          {plan.inSync && <span className="ml-2 text-green-400 text-xs">✓ {t('month_sync.in_sync')}</span>}
        </td>
        <td className="px-3 py-2 text-right text-slate-300">{plan.fileCount}</td>
        <td
          className="px-3 py-2 text-right text-slate-300"
          title={manual > 0 ? t('month_sync.manual_hint', { count: manual }) : undefined}
        >
          {plan.appCount}
        </td>
        <td className="px-3 py-2 text-right text-green-400">{plan.toInsert.length || ''}</td>
        <td className="px-3 py-2 text-right text-red-400">{plan.extras.length || ''}</td>
        <td className="px-3 py-2 text-right">
          {(plan.extras.length > 0 || plan.toInsert.length > 0 || plan.matchedByDateAmount > 0) && (
            <button className="btn-ghost text-xs" onClick={onExpand} aria-expanded={expanded}>
              {expanded ? '▲' : '▼'} {t('month_sync.details')}
            </button>
          )}
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-slate-700/50 bg-slate-900/30">
          <td />
          <td colSpan={6} className="px-3 py-2">
            <ul className="text-xs font-mono space-y-0.5">
              {plan.extras.map((e) => (
                <li key={`x${e.id}`} className="flex gap-2 text-red-300">
                  <span className="flex-shrink-0">−</span>
                  <span className="flex-shrink-0">{e.date}</span>
                  <span className="truncate flex-1 min-w-0" title={e.label.replace(/\s+/g, ' ')}>
                    {e.label.replace(/\s+/g, ' ')}
                  </span>
                  <span className="flex-shrink-0">{amount(e)}</span>
                  <span className="flex-shrink-0 opacity-70">
                    {t(e.reason === 'duplicate' ? 'import.extra_duplicate' : 'import.extra_not_in_file')}
                  </span>
                </li>
              ))}
              {plan.toInsert.map((r, i) => (
                <li key={`a${i}`} className="flex gap-2 text-green-300">
                  <span className="flex-shrink-0">+</span>
                  <span className="flex-shrink-0">{r.date}</span>
                  <span className="truncate flex-1 min-w-0" title={r.label.replace(/\s+/g, ' ')}>
                    {r.label.replace(/\s+/g, ' ')}
                  </span>
                  <span className="flex-shrink-0">{amount(r)}</span>
                </li>
              ))}
            </ul>
            {plan.matchedByDateAmount > 0 && (
              <p className="text-xs text-slate-500 mt-2">
                {t('month_sync.matched_loose', { count: plan.matchedByDateAmount })}
              </p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
