// What a tour adds on top of the repo: component notes, asserted edges, points of
// interest and tours. Kept as a folder of JSON files, one per tour, so it can be
// committed and diffed:
//
//   map.json            which directories are split, component notes, asserted edges
//   points.json         points of interest
//   <tour-id>.tour.json one tour; the id is the file name
//
// The folder is either inside the toured repo (the tours travel with the code they
// describe) or outside it (for a repo that should not gain files).
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type Stop = {
  title: string;
  note: string;
  path?: string;
  start?: number;
  end?: number;
  component?: string; // a stop on the map instead of in a file
  anchor?: string; // text of the first line when the stop was made
};
export type Tour = { id: string; title: string; summary: string; commit: string; stops: Stop[] };
export type Poi = { id: string; path: string; line: number; kind: string; note: string };
export type Asserted = {
  id: string;
  from: string;
  to: string;
  label: string;
  note?: string;
  evidence: { path: string; line: number }[];
};
export type State = {
  splits: string[];
  components: Record<string, { summary?: string; kind?: string; host?: string }>;
  edges: Asserted[];
  pois: Poi[];
  tours: Tour[];
};

const FORMAT = 1;
const MAP = 'map.json';
const POINTS = 'points.json';
const TOUR_SUFFIX = '.tour.json';
/** The folder name looked for inside a repo. */
export const IN_REPO_DIR = 'tours';

export const newId = () => randomUUID().slice(0, 8);

export type StoreLocation = { dir: string; how: 'given' | 'in the repo' | 'outside the repo' };

/** Where the tours of a repo live: the folder named on the command line, else a
 *  `tours/` folder already in the repo, else a folder under `dataDir` keyed by the repo. */
export function locateStore(repoRoot: string, toursArg: string | undefined, dataDir: string): StoreLocation {
  if (toursArg) return { dir: path.resolve(toursArg), how: 'given' };
  const inRepo = path.join(repoRoot, IN_REPO_DIR);
  if (existsSync(path.join(inRepo, MAP))) return { dir: inRepo, how: 'in the repo' };
  const key = createHash('sha1').update(repoRoot).digest('hex').slice(0, 8);
  return { dir: path.join(dataDir, `${path.basename(repoRoot)}-${key}`), how: 'outside the repo' };
}

function isStoreFile(name: string) {
  return name === MAP || name === POINTS || name.endsWith(TOUR_SUFFIX);
}

function sortKeys<T>(o: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
}

export class Store {
  state: State = { splits: [], components: {}, edges: [], pois: [], tours: [] };
  onChange: () => void = () => {};
  private written = new Map<string, string>(); // file name -> content on disk

  constructor(public dir: string) {
    mkdirSync(dir, { recursive: true });
    const read = (name: string) => {
      const text = readFileSync(path.join(dir, name), 'utf8');
      this.written.set(name, text);
      return JSON.parse(text);
    };
    if (existsSync(path.join(dir, MAP))) {
      const m = read(MAP);
      this.state.splits = m.splits ?? [];
      this.state.components = m.components ?? {};
      this.state.edges = m.edges ?? [];
    }
    if (existsSync(path.join(dir, POINTS))) this.state.pois = read(POINTS).points ?? [];
    for (const name of readdirSync(dir).sort()) {
      if (!name.endsWith(TOUR_SUFFIX)) continue;
      const t = read(name);
      this.state.tours.push({
        id: name.slice(0, -TOUR_SUFFIX.length),
        title: t.title ?? '',
        summary: t.summary ?? '',
        commit: t.commit ?? '',
        stops: t.stops ?? [],
      });
    }
  }

  /** True for a file this store writes, so the tool can leave it out of the repo it shows. */
  owns(absPath: string): boolean {
    return path.dirname(absPath) === this.dir && isStoreFile(path.basename(absPath));
  }

  private files(): Map<string, string> {
    const s = this.state;
    const out = new Map<string, unknown>();
    out.set(MAP, { format: FORMAT, splits: [...s.splits].sort(), components: sortKeys(s.components), edges: s.edges });
    out.set(POINTS, { format: FORMAT, points: s.pois });
    for (const t of s.tours) {
      out.set(t.id + TOUR_SUFFIX, { format: FORMAT, title: t.title, summary: t.summary, commit: t.commit, stops: t.stops });
    }
    return new Map([...out].map(([name, value]) => [name, JSON.stringify(value, null, 2) + '\n']));
  }

  /** Write the files whose content changed; remove the files of deleted tours. */
  save() {
    const want = this.files();
    for (const [name, text] of want) {
      if (this.written.get(name) === text) continue;
      const file = path.join(this.dir, name);
      writeFileSync(file + '.tmp', text);
      renameSync(file + '.tmp', file);
      this.written.set(name, text);
    }
    for (const name of [...this.written.keys()]) {
      if (want.has(name)) continue;
      try {
        unlinkSync(path.join(this.dir, name));
      } catch {}
      this.written.delete(name);
    }
    this.onChange();
  }

  /** A file-name-safe id from a title, unique among the tours. */
  newTourId(title: string): string {
    const base =
      title
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'tour';
    let id = base;
    for (let n = 2; this.state.tours.some((t) => t.id === id); n++) id = `${base}-${n}`;
    return id;
  }

  tour(id: string): Tour {
    const t = this.state.tours.find((x) => x.id === id || x.title === id);
    if (!t) throw new Error(`no tour "${id}"`);
    return t;
  }
}
