/** The parts of an xterm buffer needed to read it as text. */
export interface TextBuffer {
  length: number;
  getLine(y: number): { isWrapped: boolean; translateToString(trimRight?: boolean): string } | undefined;
}

/**
 * Plain text of what the terminal shows: escape codes are already applied by xterm,
 * so progress lines that redraw in place appear once. Soft-wrapped rows are joined.
 */
export function bufferToText(buf: TextBuffer): string {
  const lines: string[] = [];
  for (let y = 0; y < buf.length; y++) {
    const line = buf.getLine(y);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}
