// The repository being toured. Read-only: nothing here writes to it.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';

const BINARY_EXT = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'ico', 'woff', 'woff2', 'ttf', 'otf', 'pdf', 'zip', 'gz',
  'tar', 'bin', 'onnx', 'wav', 'mp3', 'mp4', 'mov', 'db', 'sqlite', 'pyc', 'so', 'dylib', 'jar',
]);
const MAX_TEXT_BYTES = 2_000_000;

export function extOf(p: string): string {
  const base = p.slice(p.lastIndexOf('/') + 1);
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

export class Repo {
  root: string;
  name: string;
  head = '';
  branch = '';
  dirty = false;
  files: string[] = [];
  private fileSet = new Set<string>();
  /** Files to leave out of the listing (the tour store's own files, when it is inside the repo). */
  hide: (absPath: string) => boolean = () => false;
  private cache = new Map<string, { mtime: number; text: string }>();

  constructor(root: string) {
    this.root = path.resolve(root);
    this.name = path.basename(this.root);
    this.refresh();
  }

  private git(...args: string[]): string {
    return execFileSync('git', ['-C', this.root, ...args], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    });
  }

  refresh() {
    try {
      this.head = this.git('rev-parse', '--short', 'HEAD').trim();
      this.branch = this.git('rev-parse', '--abbrev-ref', 'HEAD').trim();
      this.dirty = this.git('status', '--porcelain').trim().length > 0;
    } catch {
      this.head = '';
    }
    // Tracked files plus untracked files that are not ignored.
    const out = this.git('ls-files', '-z', '-co', '--exclude-standard');
    this.files = out
      .split('\0')
      .filter(Boolean)
      .filter((f) => existsSync(path.join(this.root, f)) && !this.hide(path.join(this.root, f)))
      .sort();
    this.fileSet = new Set(this.files);
  }

  has(p: string): boolean {
    return this.fileSet.has(p);
  }

  abs(p: string): string {
    return path.join(this.root, p);
  }

  /** Repo-relative path for an absolute path, or null if outside the repo. */
  rel(absPath: string): string | null {
    const r = path.relative(this.root, absPath);
    if (r.startsWith('..') || path.isAbsolute(r)) return null;
    return r;
  }

  isText(p: string): boolean {
    return !BINARY_EXT.has(extOf(p));
  }

  /** File text, or null when the file is binary, too large or not in the repo. */
  read(p: string): string | null {
    if (!this.has(p) || !this.isText(p)) return null;
    const abs = this.abs(p);
    let st;
    try {
      st = statSync(abs);
    } catch {
      return null;
    }
    if (!st.isFile() || st.size > MAX_TEXT_BYTES) return null;
    const hit = this.cache.get(p);
    if (hit && hit.mtime === st.mtimeMs) return hit.text;
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8000).includes(0)) return null;
    const text = buf.toString('utf8');
    this.cache.set(p, { mtime: st.mtimeMs, text });
    return text;
  }

  lines(p: string): string[] | null {
    const t = this.read(p);
    return t === null ? null : t.split('\n');
  }
}
