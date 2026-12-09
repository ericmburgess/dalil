// Code intelligence: symbol navigation through language servers, with plain-text
// fallbacks (shell functions, Markdown headings) for files no server understands.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LspClient } from './lsp.ts';
import { extOf, type Repo } from './repo.ts';

export type Loc = {
  path: string;
  line: number; // 1-based
  col: number; // 1-based
  endLine: number;
  endCol: number;
  preview?: string;
  container?: string;
};
export type External = { external: true; uri: string };

export type Sym = {
  name: string;
  kind: string;
  path: string;
  line: number;
  endLine: number;
  selLine: number;
  selCol: number;
  detail?: string;
  container?: string;
  children?: Sym[];
};

const KINDS = [
  '', 'file', 'module', 'namespace', 'package', 'class', 'method', 'property', 'field',
  'constructor', 'enum', 'interface', 'function', 'variable', 'constant', 'string', 'number',
  'boolean', 'array', 'object', 'key', 'null', 'enum member', 'struct', 'event', 'operator',
  'type parameter',
];

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'node_modules', '.bin');

const TS_LANG: Record<string, string> = {
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescriptreact',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact',
};
const SHELL_EXT = new Set(['sh', 'bash', 'zsh']);

export type Pos = { path: string; line: number; col?: number; name?: string };

export class Intel {
  private py: LspClient;
  private ts: LspClient;
  private outlineCache = new Map<string, { text: string; syms: Sym[] }>();
  private fallbackIndex: Sym[] | null = null;

  constructor(private repo: Repo) {
    // Every directory holding a pyproject.toml is an import root (and its src/, if any),
    // so imports resolve across the separate projects of a monorepo.
    const extraPaths: string[] = [];
    for (const f of repo.files) {
      if (path.basename(f) !== 'pyproject.toml') continue;
      const dir = path.dirname(f);
      extraPaths.push(repo.abs(dir));
      if (existsSync(repo.abs(path.join(dir, 'src')))) extraPaths.push(repo.abs(path.join(dir, 'src')));
    }
    this.py = new LspClient(
      {
        name: 'pyright',
        cmd: path.join(BIN, 'pyright-langserver'),
        args: ['--stdio'],
        languageId: () => 'python',
        settings: (section) => {
          if (section === 'python.analysis')
            return { extraPaths, diagnosticMode: 'openFilesOnly', autoSearchPaths: true };
          return {};
        },
      },
      repo,
    );
    this.ts = new LspClient(
      {
        name: 'typescript',
        cmd: path.join(BIN, 'tsc'),
        args: ['--lsp', '--stdio'],
        languageId: (p) => TS_LANG[extOf(p)] ?? 'typescript',
        settings: () => ({}),
      },
      repo,
    );
  }

  private hasLang(exts: Set<string> | Record<string, string>): string | undefined {
    const test = exts instanceof Set ? (e: string) => exts.has(e) : (e: string) => e in exts;
    return this.repo.files.find((f) => test(extOf(f)) && !f.includes('node_modules/'));
  }

  /** Start the servers this repo needs, so the first navigation is not the slow one. */
  warm() {
    const py = this.hasLang(new Set(['py']));
    if (py) this.py.ensureOpen(py).catch(() => {});
    const ts = this.hasLang(TS_LANG);
    if (ts) this.ts.ensureOpen(ts).catch(() => {});
  }

  status() {
    return {
      python: this.hasLang(new Set(['py'])) ? (this.py.failed ?? 'pyright') : null,
      typescript: this.hasLang(TS_LANG) ? (this.ts.failed ?? 'tsc --lsp') : null,
    };
  }

  stop() {
    this.py.stop();
    this.ts.stop();
  }

  private clientFor(p: string): LspClient | null {
    const e = extOf(p);
    if (e === 'py' || e === 'pyi') return this.py;
    if (e in TS_LANG) return this.ts;
    return null;
  }

  // ---- positions ---------------------------------------------------------

  /** Resolve {line, col} or {line, name} to a zero-based LSP position. */
  private lspPos(pos: Pos): { line: number; character: number } {
    const lines = this.repo.lines(pos.path);
    if (!lines) throw new Error(`cannot read ${pos.path}`);
    const text = lines[pos.line - 1];
    if (text === undefined) throw new Error(`${pos.path} has no line ${pos.line}`);
    if (pos.col) return { line: pos.line - 1, character: pos.col - 1 };
    if (pos.name) {
      const re = new RegExp(`(?<![\\w$])${pos.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`);
      const m = re.exec(text);
      if (!m) throw new Error(`"${pos.name}" is not on line ${pos.line} of ${pos.path}: ${text.trim()}`);
      return { line: pos.line - 1, character: m.index };
    }
    throw new Error('give col or name');
  }

  private toLoc(client: LspClient, uri: string, range: any): Loc | External {
    const p = client.pathOf(uri);
    if (p === null || !this.repo.has(p)) return { external: true, uri };
    const loc: Loc = {
      path: p,
      line: range.start.line + 1,
      col: range.start.character + 1,
      endLine: range.end.line + 1,
      endCol: range.end.character + 1,
    };
    const lines = this.repo.lines(p);
    if (lines) loc.preview = (lines[loc.line - 1] ?? '').trim().slice(0, 200);
    return loc;
  }

  private normLocations(client: LspClient, res: any): (Loc | External)[] {
    if (!res) return [];
    const arr = Array.isArray(res) ? res : [res];
    return arr.map((l: any) =>
      'targetUri' in l
        ? this.toLoc(client, l.targetUri, l.targetSelectionRange ?? l.targetRange)
        : this.toLoc(client, l.uri, l.range),
    );
  }

  private async locQuery(method: string, pos: Pos, extra: object = {}) {
    const client = this.clientFor(pos.path);
    if (!client) return { supported: false as const, results: [] };
    await client.ensureOpen(pos.path);
    const res = await client.request(method, {
      textDocument: { uri: client.uri(pos.path) },
      position: this.lspPos(pos),
      ...extra,
    });
    const results = this.normLocations(client, res);
    await this.addContainers(results);
    return { supported: true as const, results };
  }

  definition(pos: Pos) {
    return this.locQuery('textDocument/definition', pos);
  }
  implementations(pos: Pos) {
    return this.locQuery('textDocument/implementation', pos);
  }
  references(pos: Pos) {
    return this.locQuery('textDocument/references', pos, { context: { includeDeclaration: false } });
  }

  async hover(pos: Pos): Promise<string | null> {
    const client = this.clientFor(pos.path);
    if (!client) return null;
    await client.ensureOpen(pos.path);
    const res: any = await client.request('textDocument/hover', {
      textDocument: { uri: client.uri(pos.path) },
      position: this.lspPos(pos),
    });
    if (!res?.contents) return null;
    const c = res.contents;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map((x) => (typeof x === 'string' ? x : x.value)).join('\n\n');
    return c.value ?? null;
  }

  /** Functions that call the function at this position. */
  async callers(pos: Pos) {
    const client = this.clientFor(pos.path);
    if (!client) return { supported: false as const, results: [] };
    await client.ensureOpen(pos.path);
    const items: any[] =
      (await client.request('textDocument/prepareCallHierarchy', {
        textDocument: { uri: client.uri(pos.path) },
        position: this.lspPos(pos),
      })) ?? [];
    const results: (Loc | External)[] = [];
    for (const item of items) {
      const calls: any[] = (await client.request('callHierarchy/incomingCalls', { item })) ?? [];
      for (const c of calls) {
        for (const r of c.fromRanges?.length ? c.fromRanges : [c.from.selectionRange]) {
          const loc = this.toLoc(client, c.from.uri, r);
          if (!('external' in loc)) loc.container = c.from.name;
          results.push(loc);
        }
      }
    }
    return { supported: true as const, results };
  }

  // ---- outline -----------------------------------------------------------

  async outline(p: string): Promise<Sym[]> {
    const text = this.repo.read(p);
    if (text === null) return [];
    const hit = this.outlineCache.get(p);
    if (hit && hit.text === text) return hit.syms;
    let syms: Sym[] = [];
    const client = this.clientFor(p);
    if (client) {
      try {
        await client.ensureOpen(p);
        const res: any[] =
          (await client.request('textDocument/documentSymbol', {
            textDocument: { uri: client.uri(p) },
          })) ?? [];
        const conv = (s: any): Sym => {
          const range = s.range ?? s.location.range;
          const sel = s.selectionRange ?? range;
          // Locals inside a function are noise in an outline; keep nested functions and classes.
          const inFunction = [6, 9, 12].includes(s.kind);
          const kids: Sym[] = (s.children ?? [])
            .filter((c: any) => !(inFunction && [13, 14].includes(c.kind)))
            .map(conv);
          return {
            name: s.name,
            kind: KINDS[s.kind] ?? 'symbol',
            path: p,
            line: range.start.line + 1,
            endLine: range.end.line + 1,
            selLine: sel.start.line + 1,
            selCol: sel.start.character + 1,
            detail: s.detail || undefined,
            children: kids.length ? kids : undefined,
          };
        };
        syms = res.map(conv);
      } catch {
        syms = [];
      }
    } else {
      syms = fallbackOutline(p, text);
    }
    this.outlineCache.set(p, { text, syms });
    return syms;
  }

  /** Innermost symbol whose range holds the line, as "Outer.inner". */
  async enclosing(p: string, line: number): Promise<string | undefined> {
    const names: string[] = [];
    let level = await this.outline(p);
    for (;;) {
      const s = level.find(
        (x) => x.line <= line && line <= x.endLine && !['variable', 'constant', 'property', 'field'].includes(x.kind),
      );
      if (!s) break;
      names.push(s.name);
      level = s.children ?? [];
    }
    return names.length ? names.join('.') : undefined;
  }

  private async addContainers(results: (Loc | External)[]) {
    const files = new Set<string>();
    for (const r of results) {
      if ('external' in r) continue;
      if (files.size >= 40 && !files.has(r.path)) continue;
      files.add(r.path);
      r.container = await this.enclosing(r.path, r.line);
    }
  }

  // ---- symbol search -----------------------------------------------------

  private buildFallbackIndex(): Sym[] {
    if (this.fallbackIndex) return this.fallbackIndex;
    const out: Sym[] = [];
    for (const f of this.repo.files) {
      const e = extOf(f);
      if (!SHELL_EXT.has(e) && e !== 'md') continue;
      const text = this.repo.read(f);
      if (text === null) continue;
      const walk = (s: Sym) => {
        out.push({ ...s, children: undefined });
        s.children?.forEach(walk);
      };
      fallbackOutline(f, text).forEach(walk);
    }
    this.fallbackIndex = out;
    return out;
  }

  async findSymbol(query: string, limit = 60): Promise<Sym[]> {
    const q = query.trim();
    if (!q) return [];
    const viaLsp = async (client: LspClient, probe: string | undefined): Promise<Sym[]> => {
      if (!probe) return [];
      try {
        await client.ensureOpen(probe);
        const res: any[] = (await client.request('workspace/symbol', { query: q }, 8000)) ?? [];
        const out: Sym[] = [];
        for (const s of res) {
          const p = client.pathOf(s.location.uri);
          if (p === null || !this.repo.has(p)) continue;
          const r = s.location.range;
          out.push({
            name: s.name,
            kind: KINDS[s.kind] ?? 'symbol',
            path: p,
            line: r.start.line + 1,
            endLine: r.end.line + 1,
            selLine: r.start.line + 1,
            selCol: r.start.character + 1,
            container: s.containerName || undefined,
          });
        }
        return out;
      } catch {
        return [];
      }
    };
    const lq = q.toLowerCase();
    const [py, ts] = await Promise.all([
      viaLsp(this.py, this.hasLang(new Set(['py']))),
      viaLsp(this.ts, this.hasLang(TS_LANG)),
    ]);
    const fb = this.buildFallbackIndex().filter((s) => s.name.toLowerCase().includes(lq));
    const rank = (s: Sym) => {
      const n = s.name.toLowerCase();
      const base = n === lq ? 0 : n.startsWith(lq) ? 1 : n.includes(lq) ? 2 : 3;
      return base + (s.kind === 'heading' ? 0.5 : 0) + (['variable', 'property', 'field'].includes(s.kind) ? 0.2 : 0);
    };
    const seen = new Set<string>();
    return [...py, ...ts, ...fb]
      .filter((s) => {
        const k = `${s.path}:${s.line}:${s.name}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length || a.path.localeCompare(b.path))
      .slice(0, limit);
  }
}

// ---- fallbacks for files without a language server -------------------------

function fallbackOutline(p: string, text: string): Sym[] {
  const e = extOf(p);
  const lines = text.split('\n');
  if (SHELL_EXT.has(e) || (e === '' && /^#!.*\b(ba|z)?sh\b/.test(lines[0] ?? ''))) {
    const out: Sym[] = [];
    const re = /^(\s*)(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*(\{?)/;
    for (let i = 0; i < lines.length; i++) {
      const m = re.exec(lines[i]);
      if (!m) continue;
      let end = i;
      if (!/\}\s*(#.*)?$/.test(lines[i]) || !m[3]) {
        for (let j = i + 1; j < lines.length; j++) {
          if (lines[j].startsWith(m[1] + '}')) {
            end = j;
            break;
          }
        }
      }
      out.push({
        name: m[2], kind: 'function', path: p, line: i + 1, endLine: end + 1,
        selLine: i + 1, selCol: lines[i].indexOf(m[2]) + 1,
      });
    }
    return out;
  }
  if (e === 'md') {
    const flat: (Sym & { level: number })[] = [];
    let fence = false;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
      if (fence) continue;
      const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(lines[i]);
      if (!m) continue;
      flat.push({
        name: m[2], kind: 'heading', path: p, line: i + 1, endLine: lines.length,
        selLine: i + 1, selCol: m[1].length + 2, level: m[1].length,
      });
    }
    for (let i = 0; i < flat.length; i++) {
      const next = flat.slice(i + 1).find((h) => h.level <= flat[i].level);
      if (next) flat[i].endLine = next.line - 1;
    }
    const roots: Sym[] = [];
    const stack: (Sym & { level: number })[] = [];
    for (const h of flat) {
      while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) (parent.children ??= []).push(h);
      else roots.push(h);
      stack.push(h);
    }
    return roots;
  }
  return [];
}
