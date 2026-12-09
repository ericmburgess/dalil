// What the tour adds on top of the repo: component notes, asserted edges, points of
// interest and tours. Kept outside the repo, one JSON file per repo.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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

export const newId = () => randomUUID().slice(0, 8);

export class Store {
  state: State = { splits: [], components: {}, edges: [], pois: [], tours: [] };
  file: string;
  onChange: () => void = () => {};

  constructor(dataDir: string, repoRoot: string) {
    const key = createHash('sha1').update(repoRoot).digest('hex').slice(0, 8);
    const dir = path.join(dataDir, `${path.basename(repoRoot)}-${key}`);
    mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'state.json');
    if (existsSync(this.file)) {
      this.state = { ...this.state, ...JSON.parse(readFileSync(this.file, 'utf8')) };
    }
  }

  save() {
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.state, null, 1));
    renameSync(tmp, this.file);
    this.onChange();
  }

  tour(id: string): Tour {
    const t = this.state.tours.find((x) => x.id === id || x.title === id);
    if (!t) throw new Error(`no tour "${id}"`);
    return t;
  }
}
