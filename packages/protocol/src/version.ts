/** Protocol is `major.minor`; minor differences are backwards compatible. */
export const PROTOCOL_VERSION = '1.0';

export function parseVersion(v: string): { major: number; minor: number } | null {
  const m = /^(\d+)\.(\d+)$/.exec(v);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]) };
}

export function isCompatible(a: string, b: string): boolean {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  return !!pa && !!pb && pa.major === pb.major;
}
