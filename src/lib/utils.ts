/**
 * Convert a label into a URL/slug-safe identifier.
 * - Lowercases
 * - Strips diacritics (NFD decomposition)
 * - Replaces non-alphanumeric runs with underscore
 * - Trims leading/trailing underscores
 */
export function slugify(label: string): string {
  return label
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * Generate a SHA-256-like dedup hash for a transaction.
 * Uses a simple string concatenation for now — the actual SHA is computed at import time.
 * This is the canonical key shape: date|label|amount
 */
export function dedupKey(date: string, label: string, amount: number): string {
  return `${date}|${label.trim()}|${amount.toFixed(2)}`;
}

/**
 * Known bank operation type prefixes, accent-free and upper-case.
 * Order matters: longer matches first to avoid partial matching.
 */
const OPERATION_TYPES = [
  'ANNUL. OPE. DEBITRICES',
  'RETRAIT AU DISTRIBUTEUR',
  'VIREMENT EN VOTRE FAVEUR',
  'REMISE DE CHEQUE',
  'REMISE CHEQUE',
  'PAIEMENT PAR CARTE',
  'PAIEMENT CARTE',
  'VIREMENT EMIS',
  'VIREMENT RECU',
  'PRELEVEMENT',
  'VIREMENT',
  'CHEQUE',
];

/** Longest type label we accept when inferring a type from a first line. */
const MAX_INFERRED_TYPE_LENGTH = 32;

/** Upper-case and strip accents while keeping the string length (so indexes still line up). */
function foldKeepLength(s: string): string {
  return s.replace(/[\u00c0-\u017f]/g, (ch) => ch.normalize('NFD')[0]).toUpperCase();
}

function flatten(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Split a bank label into operation type and detail.
 * Handles the three shapes seen in practice:
 *  - "PAIEMENT PAR CARTE      X0475 CARREFOUR MARKET 75 PARIS 29/08"
 *  - multi-line exports: "Virement émis\nVIR INST vers X" (or joined with " - " by the CSV import)
 *  - anything else with a short first line / a 3-space gap.
 *
 * e.g. → { type: "Carte", detail: "CARREFOUR MARKET 75 PARIS 29/08" }
 */
export function splitLabel(label: string): { type: string; detail: string } {
  const folded = foldKeepLength(label.trimStart());
  const text = label.trimStart();

  for (const prefix of OPERATION_TYPES) {
    if (folded.startsWith(prefix)) {
      // Strip separators between the type and the detail (spaces, newlines, " - ", ":")
      let rest = text.slice(prefix.length).replace(/^[\s:-]+/, '');
      // Remove the card number pattern "X0475 " at the start of the detail
      rest = rest.replace(/^X\d{4}\s+/i, '');
      rest = flatten(rest);
      return { type: friendlyType(prefix), detail: rest || flatten(label) };
    }
  }

  // Unknown bank: a short first line is the type, the remaining lines the detail
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1 && lines[0].length <= MAX_INFERRED_TYPE_LENGTH) {
    return { type: lines[0], detail: flatten(lines.slice(1).join(' ')) };
  }

  // Otherwise try splitting on the first large whitespace gap
  const gapMatch = text.match(/^(\S+(?:\s\S+)*?)\s{3,}(.+)/);
  if (gapMatch) {
    return { type: gapMatch[1].trim(), detail: flatten(gapMatch[2]) };
  }

  return { type: '', detail: flatten(label) };
}

/**
 * Compute the net total of a set of savings transactions for an investment vehicle.
 * - debit  = money deposited INTO the vehicle (+)
 * - credit = money drawn down / withdrawn FROM the vehicle (−)
 * The net can be negative (more withdrawn than deposited in the period).
 */
export function sumSavingsNet(
  transactions: { debit: number | null; credit: number | null }[]
): number {
  return transactions.reduce(
    (sum, tx) => sum + (tx.debit || 0) - (tx.credit || 0),
    0
  );
}

function friendlyType(raw: string): string {
  switch (raw) {
    case 'PAIEMENT PAR CARTE':
    case 'PAIEMENT CARTE':            return 'Carte';
    case 'VIREMENT EMIS':             return 'Virement émis';
    case 'VIREMENT EN VOTRE FAVEUR':
    case 'VIREMENT RECU':             return 'Virement reçu';
    case 'VIREMENT':                  return 'Virement';
    case 'PRELEVEMENT':               return 'Prélèvement';
    case 'RETRAIT AU DISTRIBUTEUR':   return 'Retrait DAB';
    case 'ANNUL. OPE. DEBITRICES':    return 'Annulation';
    case 'REMISE DE CHEQUE':
    case 'REMISE CHEQUE':             return 'Remise chèque';
    case 'CHEQUE':                    return 'Chèque';
    default: return raw;
  }
}
