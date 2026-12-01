import {
  applyMapping,
  decodeCsvBytes,
  detectHeaderRow,
  guessMapping,
  headerSignature,
  readCsvTable,
  type CsvTable,
} from './csv-import';
import { parseCAFile, type ParsedImport } from './ca-parser';
import { loadCsvProfile } from '../db/csv-profiles';

/**
 * Parse the stored copy of an imported file the way the import did: xlsx with
 * the Crédit Agricole parser, CSV with the remembered (or auto-detected)
 * column mapping. Returns null when it cannot be parsed.
 */
export async function parseStoredFile(
  bytes: Uint8Array,
  filename: string,
  table?: CsvTable
): Promise<ParsedImport | null> {
  try {
    if (/\.(csv|txt)$/i.test(filename)) {
      const t = table ?? readCsvTable(decodeCsvBytes(bytes));
      const headerRow = Math.max(0, detectHeaderRow(t.rows));
      const saved = await loadCsvProfile(headerSignature(t.rows[headerRow] ?? []));
      const mapping = saved ? { ...saved, headerRow } : guessMapping(t, headerRow);
      return applyMapping(t, mapping, filename).parsed;
    }
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return parseCAFile(buffer, filename);
  } catch {
    return null;
  }
}
