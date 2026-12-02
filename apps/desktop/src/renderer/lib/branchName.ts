const FOLD: Record<string, string> = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c', ß: 'ss', æ: 'ae', ø: 'o', å: 'a' };

/** "Fix user authentication flow" → "fix-user-authentication-flow" (ASCII, max ~60 characters). */
export function slugify(text: string, max = 60): string {
  const ascii = text
    .replace(/[ıİşŞğĞüÜöÖçÇßæøå]/g, (c) => FOLD[c] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '');
  let slug = ascii.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug.length > max) slug = slug.slice(0, max).replace(/-[^-]*$/, '') || slug.slice(0, max);
  return slug;
}

/**
 * A Jira-style issue at the start of the text ("PROJ-123 Fix user authentication flow",
 * "PROJ-123: …", "[PROJ-123] …") → `feature/PROJ-123-fix-user-authentication-flow`.
 * Anything else (long text, no issue key) gives null.
 */
export function branchFromClipboard(clip: string): string | null {
  const line = clip.trim().split(/\r?\n/)[0]?.trim() ?? '';
  if (!line || line.length > 300) return null;
  const m = /^\[?([A-Z][A-Z0-9]{1,15}-\d{1,7})\]?(?:\s*[:\-–—|]\s*|\s+|$)(.*)$/.exec(line);
  if (!m) return null;
  const key = m[1]!;
  const rest = slugify(m[2] ?? '');
  return `feature/${key}${rest ? `-${rest}` : ''}`;
}
