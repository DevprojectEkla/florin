import { describe, it, expect } from 'vitest';
import { planByMonth, planImport, type DbTx, type FileTx } from '../lib/reconcile';
import { sortRows } from '../components/table/sort';
import { findDuplicateGroups, suggestedDeletions } from '../components/transactions/DuplicateFinderModal';

const f = (date: string, label: string, debit: number | null, credit: number | null = null): FileTx => ({
  date, label, debit, credit,
});
const d = (id: number, date: string, label: string, debit: number | null, credit: number | null = null): DbTx => ({
  id, date, label, debit, credit, dedup_hash: `h${id}`,
});

describe('planImport', () => {
  it('keeps two identical consecutive rows of the file (two identical purchases)', () => {
    const plan = planImport([f('2026-11-02', 'Boulangerie', 1.2), f('2026-11-02', 'Boulangerie', 1.2)], []);
    expect(plan.toInsert).toHaveLength(2);
    expect(plan.doubts).toEqual([]);
  });

  it('skips rows already in the app, by count', () => {
    const plan = planImport(
      [f('2026-11-02', 'Boulangerie', 1.2), f('2026-11-02', 'Boulangerie', 1.2)],
      [d(1, '2026-11-02', 'BOULANGERIE', 1.2)]
    );
    expect(plan.skipped).toBe(1);
    expect(plan.toInsert).toHaveLength(1);
  });

  it('flags same date and amount with another label as a doubt', () => {
    const plan = planImport(
      [f('2026-11-02', 'Carte X0001 BOULANGERIE PARIS', 1.2)],
      [d(1, '2026-11-02', 'Boulangerie', 1.2)]
    );
    expect(plan.doubts).toHaveLength(1);
    expect(plan.doubts[0].fileIndex).toBe(0);
    expect(plan.doubts[0].candidate.id).toBe(1);
    // Undecided: still inserted, and the app row is still reported
    expect(plan.toInsert).toHaveLength(1);
    expect(plan.extras.map((e) => e.id)).toEqual([1]);
  });

  it('skips a confirmed doubt and no longer reports the app row', () => {
    const plan = planImport(
      [f('2026-11-02', 'Carte X0001 BOULANGERIE PARIS', 1.2)],
      [d(1, '2026-11-02', 'Boulangerie', 1.2)],
      new Set([0])
    );
    expect(plan.toInsert).toEqual([]);
    expect(plan.skipped).toBe(1);
    expect(plan.extras).toEqual([]);
    expect(plan.doubts).toEqual([]);
  });

  it('does not flag different amounts or debit vs credit', () => {
    const plan = planImport(
      [f('2026-11-02', 'A', 5), f('2026-11-02', 'B', null, 7)],
      [d(1, '2026-11-02', 'X', 5.01), d(2, '2026-11-02', 'Y', 7)]
    );
    expect(plan.doubts).toEqual([]);
  });

  it('pairs each app row with at most one file row', () => {
    const plan = planImport(
      [f('2026-11-02', 'A', 3), f('2026-11-02', 'B', 3)],
      [d(1, '2026-11-02', 'X', 3)]
    );
    expect(plan.doubts).toHaveLength(1);
  });
});

describe('sortRows', () => {
  const cols = [
    { id: 'date', label: 'd', accessor: 'date' as const },
    { id: 'amount', label: 'a', accessor: (r: { amount: number }) => r.amount },
  ];
  it('sorts by date then amount so identical rows are adjacent', () => {
    const rows = [
      { date: '2026-01-02', amount: -5, n: 1 },
      { date: '2026-01-03', amount: -9, n: 2 },
      { date: '2026-01-02', amount: -3, n: 3 },
      { date: '2026-01-02', amount: -5, n: 4 },
    ];
    const out = sortRows(rows, cols, [
      { column: 'date', direction: 'desc' },
      { column: 'amount', direction: 'asc' },
    ]);
    expect(out.map((r) => r.n)).toEqual([2, 1, 4, 3]);
  });
});

describe('findDuplicateGroups', () => {
  const tx = (id: number, label: string, amount = 4.2, date = '2026-11-02') =>
    ({ id, account_id: 1, date, label, debit: amount, credit: null, import_batch_id: 1 }) as never;

  it('groups rows with same account/date/amount', () => {
    const groups = findDuplicateGroups([tx(1, 'A'), tx(2, 'A'), tx(3, 'B', 9)]);
    expect(groups).toHaveLength(1);
    expect(groups[0].sameLabel).toBe(true);
    expect(suggestedDeletions(groups)).toEqual([2]);
  });

  it('does not suggest deleting rows with different labels', () => {
    const groups = findDuplicateGroups([tx(1, 'A'), tx(2, 'B')]);
    expect(groups[0].sameLabel).toBe(false);
    expect(suggestedDeletions(groups)).toEqual([]);
  });
});

describe('planByMonth (file is the source of truth)', () => {
  it('keeps two real identical rows and removes the third copy', () => {
    const [plan] = planByMonth(
      [f('2026-11-02', 'Pain', 1.2), f('2026-11-02', 'Pain', 1.2)],
      [d(1, '2026-11-02', 'Pain', 1.2), d(2, '2026-11-02', 'Pain', 1.2), d(3, '2026-11-02', 'Pain', 1.2)]
    );
    expect(plan.extras.map((e) => e.id)).toEqual([3]);
    expect(plan.extras[0].reason).toBe('duplicate');
    expect(plan.toInsert).toEqual([]);
  });

  it('leaves a month alone when the app already matches', () => {
    const [plan] = planByMonth(
      [f('2026-11-02', 'Pain', 1.2), f('2026-11-02', 'Pain', 1.2)],
      [d(1, '2026-11-02', 'Pain', 1.2), d(2, '2026-11-02', 'Pain', 1.2)]
    );
    expect(plan.inSync).toBe(true);
  });

  it('adds what is missing and removes rows absent from the file', () => {
    const [plan] = planByMonth([f('2026-11-02', 'A', 5)], [d(1, '2026-11-03', 'Z', 9)]);
    expect(plan.toInsert).toHaveLength(1);
    expect(plan.extras.map((e) => e.reason)).toEqual(['not_in_file']);
  });

  it('never removes manual entries', () => {
    const manual: DbTx = { ...d(1, '2026-11-02', 'Cash', 5), dedup_hash: 'manual:x' };
    const [plan] = planByMonth([], [manual]);
    expect(plan.extras).toEqual([]);
    expect(plan.appCount).toBe(1);
  });

  it('treats same date and amount with another label as the same operation', () => {
    const [plan] = planByMonth([f('2026-11-02', 'CARTE PAIN', 1.2)], [d(1, '2026-11-02', 'Pain', 1.2)]);
    expect(plan.matchedByDateAmount).toBe(1);
    expect(plan.inSync).toBe(true);
  });

  it('plans each month independently', () => {
    const plans = planByMonth(
      [f('2026-10-30', 'A', 1), f('2026-11-02', 'B', 2)],
      [d(1, '2026-10-30', 'A', 1), d(2, '2026-10-30', 'A', 1)]
    );
    expect(plans.map((p) => [p.month, p.inSync])).toEqual([['2026-10', false], ['2026-11', false]]);
  });
});
