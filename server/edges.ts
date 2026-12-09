// The component map: components are directories, edges are connections between them.
// Every edge keeps the source that produced it and the lines that are its evidence.
//   import   - a Python import statement, resolved to a file in the repo
//   path     - a script or config file names another file's path
//   doc      - a Markdown file names another file's path
//   asserted - the agent says so (kept in the store, with whatever evidence it gave)
import path from 'node:path';
import { extOf, type Repo } from './repo.ts';
import type { Store } from './store.ts';

export type EdgeSource = 'import' | 'path' | 'doc' | 'asserted';
export type Ref = { from: string; to: string; line: number; text: string; source: EdgeSource };
export type Evidence = { path: string; line: number; text: string; to?: string };
export type Edge = {
  id: string;
  from: string;
  to: string;
  source: EdgeSource;
  label?: string;
  note?: string;
  count: number;
  evidence: Evidence[];
};
export type Component = {
  id: string;
  files: number;
  lines: number;
  langs: Record<string, number>; // extension -> lines
  summary?: string;
  kind?: string;
  host?: string;
};
export type RepoMap = { components: Component[]; edges: Edge[]; splits: string[] };

const ROOT = '(root)';
const SKIP_REF_EXT = new Set(['lock', 'svg', 'map', 'min.js', 'csv', 'ipynb']);
const MAX_REF_BYTES = 300_000;
const MAX_EVIDENCE = 40;
const MIN_SPLIT_FILES = 6;
const TOKEN = /[\w.\-/]+/g;

export class Graph {
  refsOut = new Map<string, Ref[]>();
  refsIn = new Map<string, Ref[]>();
  private lineCounts = new Map<string, number>();
  private built = false;

  constructor(
    private repo: Repo,
    private store: Store,
  ) {}

  private dirSizes = new Map<string, number>();
  private dirSize(dir: string): number {
    let n = this.dirSizes.get(dir);
    if (n === undefined) {
      n = this.repo.files.filter((f) => f.startsWith(dir + '/')).length;
      this.dirSizes.set(dir, n);
    }
    return n;
  }

  componentOf(file: string): string {
    const segs = file.split('/');
    if (segs.length === 1) return ROOT;
    let id = segs[0];
    let i = 1;
    // A split directory shows its subdirectories as components; small ones stay with it.
    while (this.store.state.splits.includes(id) && i < segs.length - 1) {
      const child = id + '/' + segs[i];
      if (this.dirSize(child) < MIN_SPLIT_FILES) break;
      id = child;
      i++;
    }
    return id;
  }

  private addRef(r: Ref) {
    if (r.from === r.to) return;
    const out = this.refsOut.get(r.from) ?? [];
    if (out.some((x) => x.to === r.to && x.line === r.line && x.source === r.source)) return;
    out.push(r);
    this.refsOut.set(r.from, out);
    const inn = this.refsIn.get(r.to) ?? [];
    inn.push(r);
    this.refsIn.set(r.to, inn);
  }

  build() {
    if (this.built) return;
    this.built = true;
    const repo = this.repo;
    const rootFiles = new Set(repo.files.filter((f) => !f.includes('/')));

    // Import roots for Python: every pyproject directory and its src/.
    const pyRoots = new Set<string>(['']);
    for (const f of repo.files) {
      if (path.basename(f) === 'pyproject.toml') {
        const d = path.posix.dirname(f);
        pyRoots.add(d === '.' ? '' : d);
        pyRoots.add(path.posix.join(d === '.' ? '' : d, 'src'));
      }
    }
    const resolveModule = (file: string, mod: string, names: string[]): string | null => {
      const dir = path.posix.dirname(file);
      const bases: string[] = [];
      const m = /^(\.+)(.*)$/.exec(mod);
      let rest = mod;
      if (m) {
        let d = dir;
        for (let i = 1; i < m[1].length; i++) d = path.posix.dirname(d);
        bases.push(d === '.' ? '' : d);
        rest = m[2];
      } else {
        bases.push(dir === '.' ? '' : dir);
        // ancestors of the file, then every project root
        let d = dir;
        while (d !== '.' && d !== '') {
          d = path.posix.dirname(d);
          bases.push(d === '.' ? '' : d);
        }
        for (const r of pyRoots) bases.push(r);
      }
      const relParts = rest ? rest.split('.') : [];
      for (const b of bases) {
        const stem = path.posix.join(b, ...relParts);
        for (const n of names) {
          const c = path.posix.join(stem, n + '.py');
          if (repo.has(c)) return c;
        }
        if (stem && repo.has(stem + '.py')) return stem + '.py';
        if (stem && repo.has(stem + '/__init__.py')) return stem + '/__init__.py';
      }
      return null;
    };

    for (const file of repo.files) {
      const ext = extOf(file);
      const text = repo.read(file);
      if (text === null) continue;
      const lines = text.split('\n');
      this.lineCounts.set(file, lines.length);
      if (SKIP_REF_EXT.has(ext) || text.length > MAX_REF_BYTES) continue;
      if (ext === 'json' && path.basename(file).startsWith('package-lock')) continue;
      const dir = path.posix.dirname(file);

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.length > 2000) continue;

        if (ext === 'py') {
          let m = /^\s*from\s+([.\w]+)\s+import\s+(.+)/.exec(line);
          if (m) {
            const names = m[2]
              .replace(/[()\\]/g, '')
              .split(',')
              .map((s) => s.trim().split(/\s+as\s+/)[0])
              .filter((s) => /^\w+$/.test(s));
            const to = resolveModule(file, m[1], names);
            if (to) this.addRef({ from: file, to, line: i + 1, text: line.trim(), source: 'import' });
          } else if ((m = /^\s*import\s+(.+)/.exec(line))) {
            for (const part of m[1].split(',')) {
              const mod = part.trim().split(/\s+as\s+/)[0];
              if (!/^[\w.]+$/.test(mod)) continue;
              const to = resolveModule(file, mod, []);
              if (to) this.addRef({ from: file, to, line: i + 1, text: line.trim(), source: 'import' });
            }
          }
        }

        if (!line.includes('.') && !line.includes('/')) continue;
        for (const tm of line.matchAll(TOKEN)) {
          let tok = tm[0].replace(/^\.\//, '').replace(/[.,:;]+$/, '');
          if (tok.length < 4 || !/[A-Za-z]/.test(tok) || !/[./]/.test(tok)) continue;
          const to = this.resolvePath(tok, dir, rootFiles);
          if (to) this.addRef({ from: file, to, line: i + 1, text: line.trim().slice(0, 200), source: ext === 'md' ? 'doc' : 'path' });
        }
      }
    }
  }

  /** A path-like token to a repo file: relative to the mentioning file's directory, or
   *  repo-relative, also after dropping leading segments ($HERE/.., ~/src/project/...). */
  private resolvePath(tok: string, dir: string, rootFiles: Set<string>): string | null {
    const repo = this.repo;
    const segs = tok.split('/').filter((s, i) => s !== '' || i > 0);
    for (let drop = 0; drop < Math.min(segs.length, 5); drop++) {
      const t = segs.slice(drop).join('/');
      if (!t || t.endsWith('/')) continue;
      const hasSlash = t.includes('/');
      const rel = path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, t));
      if (!rel.startsWith('..') && repo.has(rel)) return rel;
      const top = path.posix.normalize(t);
      if (hasSlash && !top.startsWith('..') && repo.has(top)) return top;
      if (!hasSlash && drop === 0 && rootFiles.has(t)) return t;
      if (!hasSlash) break;
    }
    return null;
  }

  fileRefs(file: string) {
    this.build();
    return { out: this.refsOut.get(file) ?? [], in: this.refsIn.get(file) ?? [] };
  }

  map(): RepoMap {
    this.build();
    const comps = new Map<string, Component>();
    for (const f of this.repo.files) {
      const id = this.componentOf(f);
      let c = comps.get(id);
      if (!c) comps.set(id, (c = { id, files: 0, lines: 0, langs: {} }));
      c.files++;
      const n = this.lineCounts.get(f) ?? 0;
      c.lines += n;
      const e = extOf(f) || 'none';
      if (n) c.langs[e] = (c.langs[e] ?? 0) + n;
    }
    for (const c of comps.values()) Object.assign(c, this.store.state.components[c.id] ?? {});

    const edges = new Map<string, Edge>();
    for (const refs of this.refsOut.values()) {
      for (const r of refs) {
        const from = this.componentOf(r.from);
        const to = this.componentOf(r.to);
        if (from === to) continue;
        const id = `${r.source}:${from}>${to}`;
        let e = edges.get(id);
        if (!e) edges.set(id, (e = { id, from, to, source: r.source, count: 0, evidence: [] }));
        e.count++;
        if (e.evidence.length < MAX_EVIDENCE)
          e.evidence.push({ path: r.from, line: r.line, text: r.text, to: r.to });
      }
    }
    const out = [...edges.values()];
    for (const a of this.store.state.edges) {
      out.push({
        id: `asserted:${a.id}`,
        from: a.from,
        to: a.to,
        source: 'asserted',
        label: a.label,
        note: a.note,
        count: a.evidence.length,
        evidence: a.evidence.map((ev) => ({
          path: ev.path,
          line: ev.line,
          text: (this.repo.lines(ev.path)?.[ev.line - 1] ?? '').trim().slice(0, 200),
        })),
      });
    }
    return {
      components: [...comps.values()].sort((a, b) => a.id.localeCompare(b.id)),
      edges: out,
      splits: this.store.state.splits,
    };
  }
}
