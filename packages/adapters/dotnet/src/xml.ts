/** Tiny regex-based readers for the few MSBuild / solution bits we need. No evaluation. */

export interface ProjectInfo {
  sdk: string | null;
  outputType: string | null;
  isTestProject: boolean;
  hasTestSdkPackage: boolean;
  packages: string[];
  targetFrameworks: string[];
}

function stripComments(xml: string): string {
  return xml.replace(/<!--[\s\S]*?-->/g, '');
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? '') : null;
}

function lastElementText(xml: string, name: string): string | null {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'gi');
  let last: string | null = null;
  for (let m = re.exec(xml); m; m = re.exec(xml)) last = (m[1] ?? '').trim();
  return last;
}

export function parseCsproj(raw: string): ProjectInfo {
  const xml = stripComments(raw);
  let sdk: string | null = null;
  const projectTag = /<Project\b[^>]*>/i.exec(xml);
  if (projectTag) sdk = attr(projectTag[0], 'Sdk');
  if (!sdk) {
    const sdkEl = /<Sdk\b[^>]*>/i.exec(xml);
    if (sdkEl) sdk = attr(sdkEl[0], 'Name');
  }
  if (sdk) sdk = (sdk.split(';')[0] ?? sdk).split('/')[0]!.trim() || null;

  const outputType = lastElementText(xml, 'OutputType');
  const isTest = lastElementText(xml, 'IsTestProject');

  const packages: string[] = [];
  const pkgRe = /<PackageReference\b[^>]*>/gi;
  for (let m = pkgRe.exec(xml); m; m = pkgRe.exec(xml)) {
    const name = attr(m[0], 'Include') ?? attr(m[0], 'Update');
    if (name) packages.push(name);
  }

  const tfs: string[] = [];
  const single = lastElementText(xml, 'TargetFramework');
  const multi = lastElementText(xml, 'TargetFrameworks');
  for (const v of [single, multi]) {
    if (!v) continue;
    for (const tf of v.split(';')) {
      const t = tf.trim();
      if (t && !t.includes('$(') && !tfs.includes(t)) tfs.push(t);
    }
  }

  return {
    sdk,
    outputType,
    isTestProject: isTest !== null && isTest.toLowerCase() === 'true',
    hasTestSdkPackage: packages.some((p) => p.toLowerCase() === 'microsoft.net.test.sdk'),
    packages,
    targetFrameworks: tfs,
  };
}

export function normalizePath(p: string): string {
  let out = p.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (out.startsWith('./')) out = out.slice(2);
  return out;
}

/** `.sln` text format: Project("{guid}") = "Name", "rel\path.csproj", "{guid}". */
export function parseSln(text: string): string[] {
  const out: string[] = [];
  const re = /^\s*Project\("\{[^}]*\}"\)\s*=\s*"[^"]*"\s*,\s*"([^"]+)"/gim;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const p = normalizePath(m[1] ?? '');
    if (/\.[a-z]+proj$/i.test(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

/** `.slnx` XML format: <Project Path="src/Api/Api.csproj" />. */
export function parseSlnx(raw: string): string[] {
  const xml = stripComments(raw);
  const out: string[] = [];
  const re = /<Project\b[^>]*>/gi;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const path = attr(m[0], 'Path');
    if (!path) continue;
    const p = normalizePath(path);
    if (/\.[a-z]+proj$/i.test(p) && !out.includes(p)) out.push(p);
  }
  return out;
}
