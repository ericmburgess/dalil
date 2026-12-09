// Client state. Everything that changes the repo view goes through the same server
// commands an agent uses.
export type Loc = {
  path: string;
  line: number;
  col: number;
  endLine: number;
  endCol: number;
  preview?: string;
  container?: string;
};
export type Sym = {
  name: string;
  kind: string;
  path: string;
  line: number;
  endLine: number;
  selLine: number;
  selCol: number;
  container?: string;
  children?: Sym[];
};
export type Evidence = { path: string; line: number; text: string; to?: string };
export type Edge = {
  id: string;
  from: string;
  to: string;
  source: 'import' | 'path' | 'doc' | 'asserted';
  label?: string;
  note?: string;
  count: number;
  evidence: Evidence[];
};
export type Component = {
  id: string;
  files: number;
  lines: number;
  langs: Record<string, number>;
  summary?: string;
  kind?: string;
  host?: string;
};
export type Focus =
  | { kind: 'code'; path: string; start: number; end: number; title?: string; note?: string }
  | { kind: 'map'; component?: string; edge?: string; title?: string; note?: string }
  | { kind: 'trace'; title?: string; note?: string };
export type TraceItem = { id: string; path: string; start: number; end: number; label?: string; note?: string };
export type Stop = { title: string; note: string; path?: string; start?: number; end?: number; component?: string; anchor?: string };
export type Tour = { id: string; title: string; summary: string; commit: string; stops: Stop[]; drifted: number[] };
export type Poi = { id: string; path: string; line: number; kind: string; note: string };
export type Ref = { from: string; to: string; line: number; text: string; source: string };
export type Results = { title: string; items: { path: string; line: number; text?: string; container?: string }[]; note?: string };

export async function api<T = any>(name: string, args: object = {}): Promise<T> {
  const res = await fetch(`/api/cmd/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-actor': 'human' },
    body: JSON.stringify(args),
  });
  const body = await res.json();
  if (!body.ok) throw new Error(body.error);
  return body.result;
}

class Scope {
  info = $state<any>(null);
  files = $state<string[]>([]);
  map = $state<{ components: Component[]; edges: Edge[]; splits: string[] }>({ components: [], edges: [], splits: [] });
  pois = $state<Poi[]>([]);
  tours = $state<Tour[]>([]);

  centre = $state<'map' | 'code' | 'trace'>('map');
  follow = $state(true);
  connected = $state(false);
  error = $state('');

  // shared session
  focus = $state<Focus | null>(null);
  focusSeq = 0;
  trace = $state<{ title: string; items: TraceItem[] }>({ title: '', items: [] });
  tour = $state<{ id: string; index: number } | null>(null);

  // code view
  path = $state('');
  text = $state('');
  mark = $state<{ start: number; end: number; kind: 'focus' | 'hit' } | null>(null);
  revealSeq = $state(0);
  outline = $state<Sym[]>([]);
  refs = $state<{ in: Ref[]; out: Ref[] }>({ in: [], out: [] });
  results = $state<Results | null>(null);
  cursor = $state<{ line: number; col: number } | null>(null);
  selection = $state<{ path: string; start: number; end: number; text: string } | null>(null);
  visible = $state<{ line: number; endLine: number } | null>(null);

  // map view
  component = $state<string | null>(null);
  edgePair = $state<{ from: string; to: string } | null>(null);

  private back: { path: string; line: number }[] = [];
  private fwd: { path: string; line: number }[] = [];
  canBack = $state(false);
  canFwd = $state(false);
  private ws: WebSocket | null = null;
  private reportTimer: ReturnType<typeof setTimeout> | null = null;

  async init() {
    this.info = await api('repo_info');
    this.files = await api('tree');
    await this.loadStore();
    this.connect();
  }

  async loadStore() {
    const [map, pois, tours] = await Promise.all([api('map', { full: true }), api('list_pois'), api('tour_list')]);
    this.map = map;
    this.pois = pois;
    this.tours = await Promise.all(tours.map((t: any) => api('tour_get', { tour: t.id })));
  }

  private connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.report();
    };
    ws.onclose = () => {
      this.connected = false;
      setTimeout(() => this.connect(), 1500);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'store') this.loadStore();
      if (msg.type === 'hello' || msg.type === 'session') {
        const s = msg.session;
        this.trace = s.trace;
        this.tour = s.tour;
        const moved = s.focusSeq !== this.focusSeq;
        this.focus = s.focus;
        this.focusSeq = s.focusSeq;
        if (moved && s.focus && (this.follow || msg.type === 'hello')) this.goToFocus();
      }
    };
  }

  /** Tell the server what this viewer is looking at, so the agent can ask. */
  report() {
    if (this.reportTimer) clearTimeout(this.reportTimer);
    this.reportTimer = setTimeout(() => {
      if (this.ws?.readyState !== WebSocket.OPEN) return;
      const view: any = { centre: this.centre, follow: this.follow };
      if (this.centre === 'code' && this.path) {
        view.path = this.path;
        view.line = this.visible?.line;
        view.endLine = this.visible?.endLine;
        view.cursor = this.cursor ?? undefined;
        view.selection = this.selection ?? undefined;
      }
      if (this.centre === 'map') view.component = this.component ?? undefined;
      this.ws.send(JSON.stringify({ type: 'view', view }));
    }, 250);
  }

  setCentre(c: 'map' | 'code' | 'trace') {
    this.centre = c;
    this.report();
  }

  goToFocus() {
    const f = this.focus;
    if (!f) return;
    if (f.kind === 'code') this.open(f.path, { start: f.start, end: f.end, kind: 'focus' });
    else if (f.kind === 'map') {
      this.component = f.component ?? null;
      this.edgePair = null;
      this.setCentre('map');
    } else this.setCentre('trace');
  }

  /** True when this viewer is looking at what the focus points to. */
  atFocus(): boolean {
    const f = this.focus;
    if (!f) return true;
    if (f.kind === 'code') return this.centre === 'code' && this.path === f.path && this.mark?.kind === 'focus' && this.mark.start === f.start;
    if (f.kind === 'map') return this.centre === 'map' && (f.component ?? null) === this.component;
    return this.centre === 'trace';
  }

  async open(path: string, opts: { start?: number; end?: number; kind?: 'focus' | 'hit'; history?: boolean } = {}) {
    try {
      if (opts.history !== false && this.path && this.centre === 'code') {
        this.back.push({ path: this.path, line: this.cursor?.line ?? this.visible?.line ?? 1 });
        this.fwd = [];
      }
      if (path !== this.path) {
        const r = await api('read_file', { path });
        this.path = path;
        this.text = r.text;
        this.outline = [];
        this.refs = { in: [], out: [] };
        this.cursor = null;
        this.selection = null;
        api('outline', { path }).then((o) => path === this.path && (this.outline = o));
        api('file_refs', { path }).then((r) => path === this.path && (this.refs = r));
      }
      this.mark = opts.start ? { start: opts.start, end: opts.end ?? opts.start, kind: opts.kind ?? 'hit' } : null;
      this.revealSeq++;
      this.centre = 'code';
      this.canBack = this.back.length > 0;
      this.canFwd = this.fwd.length > 0;
      this.error = '';
      this.report();
    } catch (e: any) {
      this.error = e.message;
    }
  }

  goBack() {
    const b = this.back.pop();
    if (!b) return;
    if (this.path) this.fwd.push({ path: this.path, line: this.cursor?.line ?? 1 });
    this.open(b.path, { start: b.line, history: false });
  }
  goFwd() {
    const f = this.fwd.pop();
    if (!f) return;
    if (this.path) this.back.push({ path: this.path, line: this.cursor?.line ?? 1 });
    this.open(f.path, { start: f.line, history: false });
  }

  private async locs(cmd: string, pos: { line: number; col: number }) {
    const r = await api(cmd, { path: this.path, line: pos.line, col: pos.col });
    return { supported: r.supported as boolean, locs: (r.results as any[]).filter((x) => !x.external) as Loc[], external: (r.results as any[]).filter((x) => x.external).length };
  }

  /** Go to definition; at the definition itself, list usages instead. */
  async definition(pos: { line: number; col: number }) {
    try {
      const d = await this.locs('definition', pos);
      if (!d.supported) return this.unsupported();
      const here = d.locs.find((l) => l.path === this.path && l.line === pos.line);
      if (d.locs.length && here) return this.listing('references', 'Usages', pos);
      if (d.locs.length === 1) return this.open(d.locs[0].path, { start: d.locs[0].line });
      if (d.locs.length > 1) return this.showResults('Definitions', d.locs);
      this.results = { title: 'Definition', items: [], note: d.external ? 'Defined outside this repo.' : 'No definition found.' };
    } catch (e: any) {
      this.error = e.message;
    }
  }

  async listing(cmd: 'references' | 'implementations' | 'callers', title: string, pos: { line: number; col: number }) {
    try {
      const r = await this.locs(cmd, pos);
      if (!r.supported) return this.unsupported();
      this.showResults(title, r.locs);
    } catch (e: any) {
      this.error = e.message;
    }
  }

  private unsupported() {
    this.results = {
      title: 'Symbol navigation',
      items: [],
      note: 'No language server for this file type. "Referenced by" below lists files that name this one; search finds text.',
    };
  }

  showResults(title: string, locs: Loc[]) {
    this.results = {
      title,
      items: locs.map((l) => ({ path: l.path, line: l.line, text: l.preview, container: l.container })),
      note: locs.length ? undefined : 'None found in this repo.',
    };
  }

  async textSearch(query: string) {
    const r = await api('search', { query, limit: 300 });
    this.results = {
      title: `Text "${query}"`,
      items: r.hits,
      note: r.total > r.hits.length ? `Showing ${r.hits.length} of ${r.total} matches.` : r.total ? undefined : 'No matches.',
    };
    if (this.centre !== 'code') this.centre = 'code';
  }

  async pin(span: { path: string; start: number; end: number }) {
    await api('trace_add', span);
  }

  tourById(id: string) {
    return this.tours.find((t) => t.id === id);
  }
  async gotoStop(tour: string, index: number) {
    await api('tour_goto', { tour, index });
    if (!this.follow) this.goToFocus();
  }
}

export const scope = new Scope();

/** Tiny Markdown for agent notes: paragraphs, "- " lists, `code`, **bold**. */
export function renderNote(src: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s: string) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return src
    .trim()
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split('\n');
      if (lines.every((l) => /^\s*[-*]\s+/.test(l)))
        return '<ul>' + lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('') + '</ul>';
      return `<p>${inline(lines.join(' '))}</p>`;
    })
    .join('');
}

export const LANG_NAMES: Record<string, string> = {
  py: 'Python', sh: 'Shell', md: 'Markdown', js: 'JavaScript', ts: 'TypeScript', tsx: 'TSX', jsx: 'JSX',
  svelte: 'Svelte', json: 'JSON', toml: 'TOML', yml: 'YAML', yaml: 'YAML', html: 'HTML', css: 'CSS', none: 'no extension',
};
