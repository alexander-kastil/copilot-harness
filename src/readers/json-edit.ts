// Reads and edits one JSON file (comments allowed) without disturbing the rest of it: every other key and comment
// stay (the indentation of the keys next to an edit may be normalized). Used by the MCP servers and Permissions pages. No vscode import.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { applyEdits, modify, parse as parseJsonc, type ParseError } from 'jsonc-parser';

export interface JsonRead {
  exists: boolean;
  data?: Record<string, unknown>;
  /** Set when the file is there but is not a JSON object. */
  error?: string;
}

export function readJsonFile(file: string): JsonRead {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { exists: false };
  }
  if (!text.trim()) return { exists: true, data: {} };
  const errors: ParseError[] = [];
  const json = parseJsonc(text, errors, { allowTrailingComma: true });
  if (json === undefined || json === null || typeof json !== 'object' || Array.isArray(json)) return { exists: true, error: 'Not a JSON object' };
  if (errors.length) return { exists: true, error: 'Not valid JSON' };
  return { exists: true, data: json as Record<string, unknown> };
}

export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export interface JsonEdit {
  path: (string | number)[];
  /** undefined removes the key. */
  value: unknown;
}

/** The text with the edits applied in order. Throws when the text is not a JSON object. */
export function applyJsonEdits(text: string, edits: JsonEdit[]): string {
  const source = text.trim() ? text : '{}';
  const errors: ParseError[] = [];
  const json = parseJsonc(source, errors, { allowTrailingComma: true });
  if (json === undefined || json === null || typeof json !== 'object' || Array.isArray(json) || errors.length) throw new Error('The file is not valid JSON.');
  const options = { formattingOptions: { insertSpaces: true, tabSize: 2, eol: /\r\n/.test(source) ? '\r\n' : '\n' } };
  let next = source;
  for (const e of edits) next = applyEdits(next, modify(next, e.path, e.value, options));
  return next;
}

/** Writes the edits into the file, creating it (and its folder) when it does not exist. */
export function editJsonFile(file: string, edits: JsonEdit[]): void {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    // a new file
  }
  const next = applyJsonEdits(text, edits);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next.endsWith('\n') ? next : `${next}\n`, 'utf8');
}
