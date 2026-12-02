/**
 * Tiny, tolerant TOML subset reader. Understands tables, `key = "string"`,
 * (multi-line) arrays and treats everything else as a raw string. Never throws.
 */
export type TomlValue = string | string[];
export type TomlDoc = Map<string, Map<string, TomlValue>>;

/** Splits `a."b.c".d` into path segments (quotes honoured). */
function splitKey(raw: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (const ch of raw.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '.') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Strips a trailing `# comment` that is not inside a string. */
function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === '\\' && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#') return line.slice(0, i);
  }
  return line;
}

/** Net bracket depth change of a fragment (strings ignored). */
function bracketDelta(text: string): number {
  let quote: string | null = null;
  let d = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === '\\' && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '{') d++;
    else if (ch === ']' || ch === '}') d--;
  }
  return d;
}

function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && (t[0] === '"' || t[0] === "'") && t[t.length - 1] === t[0]) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return t;
}

/** Quoted strings found at array depth 1 (nested inline tables are skipped). */
function parseStringArray(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let s = '';
      while (j < text.length && text[j] !== ch) {
        if (ch === '"' && text[j] === '\\' && j + 1 < text.length) j++;
        s += text[j];
        j++;
      }
      if (depth === 1) out.push(s);
      i = j;
    } else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    else if (ch === '#') {
      while (i < text.length && text[i] !== '\n') i++;
    }
  }
  return out;
}

export function parseToml(text: string): TomlDoc {
  const doc: TomlDoc = new Map();
  let table = '';
  doc.set(table, new Map());
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = stripComment(lines[i]!).trim();
    if (!line) continue;
    if (line.startsWith('[')) {
      const m = /^\[\[?\s*([^\]]+?)\s*\]\]?$/.exec(line);
      if (m) {
        table = splitKey(m[1]!).join('.');
        if (!doc.has(table)) doc.set(table, new Map());
      }
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = splitKey(line.slice(0, eq)).join('.');
    let rest = line.slice(eq + 1).trim();
    if (rest.startsWith('[') || rest.startsWith('{')) {
      let depth = bracketDelta(rest);
      while (depth > 0 && i + 1 < lines.length) {
        i++;
        const more = stripComment(lines[i]!);
        rest += '\n' + more;
        depth += bracketDelta(more);
      }
      doc.get(table)!.set(key, rest.startsWith('[') ? parseStringArray(rest) : rest);
    } else {
      doc.get(table)!.set(key, unquote(rest));
    }
  }
  return doc;
}

export function tomlTable(doc: TomlDoc, name: string): Map<string, TomlValue> | undefined {
  return doc.get(name);
}

export function tomlHasTable(doc: TomlDoc, prefix: string): boolean {
  for (const k of doc.keys()) if (k === prefix || k.startsWith(prefix + '.')) return true;
  return false;
}

export function tomlString(doc: TomlDoc, table: string, key: string): string | undefined {
  const v = doc.get(table)?.get(key);
  return typeof v === 'string' ? v : undefined;
}

export function tomlArray(doc: TomlDoc, table: string, key: string): string[] {
  const v = doc.get(table)?.get(key);
  return Array.isArray(v) ? v : [];
}
