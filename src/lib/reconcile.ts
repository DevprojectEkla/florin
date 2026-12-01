/**
 * Import reconciliation (pure, no I/O).
 *
 * Instead of trusting per-row hashes (which break when a user deletes one of
 * two identical rows and re-imports), we compare *counts*: for every
 * (date, label, amount) the app must hold exactly as many rows as the file.
 * A file therefore inserts only what is missing, and anything the app holds
 * on the file's period that the file does not account for is reported.
 */

export interface FileTx {
  date: string; // YYYY-MM-DD
  label: string;
  debit: number | null;
  credit: number | null;
}

export interface DbTx {
  id: number;
  date: string;
  label: string;
  debit: number | null;
  credit: number | null;
  dedup_hash: string;
}

export type ExtraReason = 'duplicate' | 'not_in_file';

export interface ExtraRow extends DbTx {
  reason: ExtraReason;
}

/**
 * A file row that is not an exact match for anything in the app, yet an app
 * row with the same date and amount exists under a different label. It may be
 * the same operation exported with another wording, or a genuinely different
 * one: only the user can tell.
 */
export interface Doubt {
  /** Index of the row in the parsed file. */
  fileIndex: number;
  tx: FileTx;
  /** The app row it could be a duplicate of. */
  candidate: DbTx;
}

export interface ImportPlan {
  /** File rows that are not yet in the app, in file order. */
  toInsert: FileTx[];
  /** File rows already present (matched against an existing row). */
  skipped: number;
  /** App rows on the file's period that the file does not account for. */
  extras: ExtraRow[];
  /** Rows of `toInsert` that look like an existing row with a different label. */
  doubts: Doubt[];
}

/** Collapse whitespace and case so cosmetic differences between exports don't matter. */
export function normalizeLabel(label: string): string {
  return label.replace(/\s+/g, ' ').trim().toUpperCase();
}

/** Signed amount in cents: debits negative, credits positive. */
function cents(tx: { debit: number | null; credit: number | null }): number {
  return Math.round(((tx.credit ?? 0) - (tx.debit ?? 0)) * 100);
}

export function txKey(tx: { date: string; label: string; debit: number | null; credit: number | null }): string {
  return `${tx.date}|${normalizeLabel(tx.label)}|${cents(tx)}`;
}

/** Manual entries are legitimate even though no file contains them. */
export function isManualRow(row: { dedup_hash: string }): boolean {
  return /(^|:)manual:/.test(row.dedup_hash);
}

/** Inclusive [min, max] date of a file, or null when it has no rows. */
export function dateSpan(txs: { date: string }[]): { from: string; to: string } | null {
  if (txs.length === 0) return null;
  let from = txs[0].date;
  let to = txs[0].date;
  for (const tx of txs) {
    if (tx.date < from) from = tx.date;
    if (tx.date > to) to = tx.date;
  }
  return { from, to };
}

/** Date + signed amount, ignoring the label. */
function looseKey(tx: { date: string; debit: number | null; credit: number | null }): string {
  return `${tx.date}|${cents(tx)}`;
}

/**
 * @param fileTxs rows parsed from the file
 * @param dbRows  rows already in the app for the same account, on the file's
 *                period (callers query by dateSpan)
 * @param sameAs  indexes (in `fileTxs`) of doubtful rows the user confirmed
 *                are the same operation as the app row: they are skipped and
 *                the matching app row is no longer reported as an extra.
 */
export function planImport(
  fileTxs: FileTx[],
  dbRows: DbTx[],
  sameAs: ReadonlySet<number> = new Set()
): ImportPlan {
  // Oldest rows first: when there are surplus rows, the newest ones are the extras
  const dbByKey = new Map<string, DbTx[]>();
  for (const row of [...dbRows].sort((a, b) => a.id - b.id)) {
    const key = txKey(row);
    const list = dbByKey.get(key);
    if (list) list.push(row);
    else dbByKey.set(key, [row]);
  }

  const seen = new Map<string, number>();
  const missing: { tx: FileTx; index: number }[] = [];
  let skipped = 0;

  fileTxs.forEach((tx, index) => {
    const key = txKey(tx);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n <= (dbByKey.get(key)?.length ?? 0)) skipped++;
    else missing.push({ tx, index });
  });

  // App rows the file does not explain by exact match (manual ones included,
  // they can be doubts but are never reported as extras)
  const surplus: ExtraRow[] = [];
  const unexplained: DbTx[] = [];
  for (const [key, rows] of dbByKey) {
    const inFile = seen.get(key) ?? 0;
    for (const row of rows.slice(inFile)) {
      unexplained.push(row);
      if (!isManualRow(row)) {
        surplus.push({ ...row, reason: inFile === 0 ? 'not_in_file' : 'duplicate' });
      }
    }
  }

  // Pair each missing file row with an unexplained app row of the same date and
  // amount, one to one, in file order / oldest app row first.
  const pool = new Map<string, DbTx[]>();
  for (const row of unexplained.sort((a, b) => a.id - b.id)) {
    const key = looseKey(row);
    const list = pool.get(key);
    if (list) list.push(row);
    else pool.set(key, [row]);
  }
  const doubts: Doubt[] = [];
  for (const { tx, index } of missing) {
    const candidate = pool.get(looseKey(tx))?.shift();
    if (candidate) doubts.push({ fileIndex: index, tx, candidate });
  }

  // Apply the user's answers
  const confirmed = doubts.filter((d) => sameAs.has(d.fileIndex));
  const confirmedIdx = new Set(confirmed.map((d) => d.fileIndex));
  const confirmedDbIds = new Set(confirmed.map((d) => d.candidate.id));

  const toInsert = missing.filter((m) => !confirmedIdx.has(m.index)).map((m) => m.tx);
  skipped += confirmed.length;

  const extras = surplus.filter((r) => !confirmedDbIds.has(r.id));
  extras.sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));

  return {
    toInsert,
    skipped,
    extras,
    doubts: doubts.filter((d) => !confirmedIdx.has(d.fileIndex)),
  };
}

// ─── Strict month-by-month sync ──────────────────────────────────────────────

export interface MonthPlan {
  /** YYYY-MM */
  month: string;
  /** Rows the file holds in that month. */
  fileCount: number;
  /** Rows the app holds in that month (manual entries included). */
  appCount: number;
  /** File rows missing from the app. */
  toInsert: FileTx[];
  /** App rows the file does not account for: true duplicates and rows absent from the file. */
  extras: ExtraRow[];
  /**
   * File rows paired with an app row on date and amount only (labels differ).
   * Strict sync treats them as the same operation: the app row is kept, so its
   * category and notes survive.
   */
  matchedByDateAmount: number;
  /** Nothing to add or remove. */
  inSync: boolean;
}

/**
 * Treat the file as the source of truth, one month at a time (rows never
 * move across months, so months are independent). Within a month the app must
 * end up with exactly as many rows as the file for every (date, label, amount):
 * two identical purchases in the file are both kept, a third copy in the app is
 * a duplicate.
 *
 * @param dbRows app rows of the same account covering the file's period
 */
export function planByMonth(fileTxs: FileTx[], dbRows: DbTx[]): MonthPlan[] {
  const months = new Set<string>();
  const fileByMonth = new Map<string, FileTx[]>();
  const dbByMonth = new Map<string, DbTx[]>();
  for (const tx of fileTxs) {
    const m = tx.date.slice(0, 7);
    months.add(m);
    (fileByMonth.get(m) ?? fileByMonth.set(m, []).get(m)!).push(tx);
  }
  for (const row of dbRows) {
    const m = row.date.slice(0, 7);
    months.add(m);
    (dbByMonth.get(m) ?? dbByMonth.set(m, []).get(m)!).push(row);
  }

  return [...months].sort().map((month) => {
    const file = fileByMonth.get(month) ?? [];
    const db = dbByMonth.get(month) ?? [];
    const first = planImport(file, db);
    // Same date and amount, other label: same operation, keep the app row
    const sameAs = new Set(first.doubts.map((d) => d.fileIndex));
    const plan = sameAs.size > 0 ? planImport(file, db, sameAs) : first;
    return {
      month,
      fileCount: file.length,
      appCount: db.length,
      toInsert: plan.toInsert,
      extras: plan.extras,
      matchedByDateAmount: sameAs.size,
      inSync: plan.toInsert.length === 0 && plan.extras.length === 0,
    };
  });
}
