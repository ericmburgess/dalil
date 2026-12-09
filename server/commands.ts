// Every operation of the scope, in one table. The browser calls these over HTTP and an
// agent calls the same ones as MCP tools: what a person can do here, an agent can too.
import { execFile } from 'node:child_process';
import * as z from 'zod/v4';
import type { Graph } from './edges.ts';
import type { Intel } from './intel.ts';
import type { Repo } from './repo.ts';
import type { Session } from './session.ts';
import { newId, type Stop, type Store } from './store.ts';

export type Ctx = {
  repo: Repo;
  intel: Intel;
  graph: Graph;
  store: Store;
  session: Session;
  actor: 'agent' | 'human';
};

export type Command = {
  name: string;
  description: string;
  shape: Record<string, z.ZodType>;
  run: (args: any, ctx: Ctx) => Promise<unknown> | unknown;
};

const P = z.string().describe('Repo-relative file path');
const posShape = {
  path: P,
  line: z.number().int().describe('1-based line'),
  col: z.number().int().optional().describe('1-based column of the symbol'),
  name: z.string().optional().describe('Instead of col: the symbol text as it appears on that line'),
};

function span(ctx: Ctx, path: string, start?: number, end?: number) {
  const lines = ctx.repo.lines(path);
  if (!lines) throw new Error(`no readable file "${path}" in ${ctx.repo.name}`);
  const s = Math.max(1, Math.min(start ?? 1, lines.length));
  const e = Math.max(s, Math.min(end ?? s, lines.length));
  return { path, start: s, end: e, anchor: lines[s - 1] };
}

function componentId(ctx: Ctx, id: string) {
  const ids = ctx.graph.map().components.map((c) => c.id);
  if (!ids.includes(id)) throw new Error(`no component "${id}". Components: ${ids.join(', ')}`);
  return id;
}

function rg(root: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('rg', args, { cwd: root, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      if (err && (err as any).code !== 1) reject(err);
      else resolve(stdout);
    });
  });
}

/** Indexes of the stops whose first line no longer reads as it did when the stop was made. */
function driftedStops(ctx: Ctx, stops: Stop[]): number[] {
  const out: number[] = [];
  stops.forEach((s, i) => {
    if (!s.path || s.anchor === undefined) return;
    const lines = ctx.repo.lines(s.path);
    if (!lines || lines[(s.start ?? 1) - 1] !== s.anchor) out.push(i);
  });
  return out;
}

function gotoStop(ctx: Ctx, tourId: string, index: number) {
  const tour = ctx.store.tour(tourId);
  const stop = tour.stops[index];
  if (!stop) throw new Error(`tour "${tour.title}" has stops 0 to ${tour.stops.length - 1}`);
  ctx.session.tour = { id: tour.id, index };
  const title = `${index + 1}/${tour.stops.length} ${stop.title}`;
  if (stop.path) {
    ctx.session.setFocus(
      { kind: 'code', path: stop.path, start: stop.start ?? 1, end: stop.end ?? stop.start ?? 1, title, note: stop.note },
      ctx.actor,
    );
  } else {
    ctx.session.setFocus({ kind: 'map', component: stop.component, title, note: stop.note }, ctx.actor);
  }
  return { tour: tour.id, index, stop };
}

export const commands: Command[] = [
  // ---- reading the repo --------------------------------------------------
  {
    name: 'repo_info',
    description: 'The repo being toured: name, root, commit, file count, language servers, and where its tours are kept.',
    shape: {},
    run: (_a, { repo, intel, store }) => ({
      tours: store.dir,
      name: repo.name,
      root: repo.root,
      head: repo.head,
      branch: repo.branch,
      dirty: repo.dirty,
      files: repo.files.length,
      servers: intel.status(),
    }),
  },
  {
    name: 'tree',
    description: 'List files, optionally under a directory prefix.',
    shape: { prefix: z.string().optional() },
    run: ({ prefix }, { repo }) => (prefix ? repo.files.filter((f) => f.startsWith(prefix)) : repo.files),
  },
  {
    name: 'read_file',
    description: 'Read a file or a line range of it.',
    shape: { path: P, start: z.number().int().optional(), end: z.number().int().optional() },
    run: ({ path, start, end }, { repo }) => {
      const lines = repo.lines(path);
      if (!lines) throw new Error(`no readable file "${path}"`);
      const s = Math.max(1, start ?? 1);
      const e = Math.min(lines.length, end ?? lines.length);
      return { path, start: s, end: e, total: lines.length, text: lines.slice(s - 1, e).join('\n') };
    },
  },
  {
    name: 'outline',
    description: 'Symbols defined in a file, nested (classes, functions; headings for Markdown).',
    shape: { path: P },
    run: ({ path }, { intel }) => intel.outline(path),
  },
  {
    name: 'find_symbol',
    description: 'Search symbols by name across the repo.',
    shape: { query: z.string(), limit: z.number().int().optional() },
    run: ({ query, limit }, { intel }) => intel.findSymbol(query, limit),
  },
  {
    name: 'search',
    description: 'Text search across the repo (ripgrep). Literal unless regex is true.',
    shape: {
      query: z.string(),
      regex: z.boolean().optional(),
      glob: z.string().optional().describe('e.g. "*.py" or "microservices/**"'),
      limit: z.number().int().optional(),
    },
    run: async ({ query, regex, glob, limit }, { repo }) => {
      const args = ['--json', '-S', '--max-columns', '300'];
      if (!regex) args.push('-F');
      if (glob) args.push('-g', glob);
      args.push('--', query, '.');
      const out = await rg(repo.root, args);
      const hits: { path: string; line: number; text: string }[] = [];
      const max = limit ?? 200;
      let total = 0;
      for (const l of out.split('\n')) {
        if (!l.startsWith('{"type":"match"')) continue;
        total++;
        if (hits.length >= max) continue;
        const m = JSON.parse(l).data;
        hits.push({
          path: (m.path.text as string).replace(/^\.\//, ''),
          line: m.line_number,
          text: (m.lines.text ?? '').trimEnd().slice(0, 300),
        });
      }
      return { total, hits };
    },
  },
  {
    name: 'definition',
    description: 'Go to definition of the symbol at a position (Python, TypeScript, JavaScript).',
    shape: posShape,
    run: (a, { intel }) => intel.definition(a),
  },
  {
    name: 'references',
    description: 'Find usages of the symbol at a position.',
    shape: posShape,
    run: (a, { intel }) => intel.references(a),
  },
  {
    name: 'implementations',
    description: 'Find implementations or subclasses of the symbol at a position.',
    shape: posShape,
    run: (a, { intel }) => intel.implementations(a),
  },
  {
    name: 'callers',
    description: 'Functions that call the function at a position.',
    shape: posShape,
    run: (a, { intel }) => intel.callers(a),
  },
  {
    name: 'hover',
    description: 'Type and documentation of the symbol at a position.',
    shape: posShape,
    run: async (a, { intel }) => ({ text: await intel.hover(a) }),
  },
  {
    name: 'file_refs',
    description:
      'Files this file points to and files that point to it: Python imports and path mentions. Works for any file type, including shell scripts and docs.',
    shape: { path: P },
    run: ({ path }, { graph }) => graph.fileRefs(path),
  },

  // ---- the map -----------------------------------------------------------
  {
    name: 'map',
    description:
      'Components (directories) and the edges between them. Each edge has a source: "import" (Python import resolved in the repo), "path" (a script or config names another file), "doc" (a Markdown file names another file), "asserted" (added by an agent). Evidence is trimmed to 3 lines per edge; use map_edge for all of it.',
    shape: { full: z.boolean().optional() },
    run: ({ full }, { graph }) => {
      const m = graph.map();
      return full ? m : { ...m, edges: m.edges.map((e) => ({ ...e, evidence: e.evidence.slice(0, 3) })) };
    },
  },
  {
    name: 'map_edge',
    description: 'One edge with all its evidence lines.',
    shape: { id: z.string() },
    run: ({ id }, { graph }) => {
      const e = graph.map().edges.find((x) => x.id === id);
      if (!e) throw new Error(`no edge "${id}"`);
      return e;
    },
  },
  {
    name: 'map_split',
    description: 'Show a directory as its subdirectories on the map instead of one component. split=false undoes it.',
    shape: { path: z.string(), split: z.boolean().optional() },
    run: ({ path, split }, { store }) => {
      const s = new Set(store.state.splits);
      if (split === false) s.delete(path);
      else s.add(path);
      store.state.splits = [...s];
      store.save();
      return { splits: store.state.splits };
    },
  },
  {
    name: 'annotate_component',
    description: 'Describe a component on the map: one-line summary, kind (service, library, tool, docs...), host it runs on.',
    shape: {
      id: z.string(),
      summary: z.string().optional(),
      kind: z.string().optional(),
      host: z.string().optional(),
    },
    run: (a, ctx) => {
      const id = componentId(ctx, a.id);
      const cur = ctx.store.state.components[id] ?? {};
      for (const k of ['summary', 'kind', 'host'] as const) if (a[k] !== undefined) cur[k] = a[k] || undefined;
      ctx.store.state.components[id] = cur;
      ctx.store.save();
      return { id, ...cur };
    },
  },
  {
    name: 'assert_edge',
    description:
      'Add an edge the index cannot see (HTTP call, queue, config string, convention). It is drawn as asserted, not proven; give the lines that support it as evidence.',
    shape: {
      from: z.string().describe('Component id'),
      to: z.string().describe('Component id'),
      label: z.string().describe('What flows, e.g. "HTTP GET /api/weather"'),
      note: z.string().optional(),
      evidence: z.array(z.object({ path: P, line: z.number().int() })).optional(),
    },
    run: (a, ctx) => {
      const edge = {
        id: newId(),
        from: componentId(ctx, a.from),
        to: componentId(ctx, a.to),
        label: a.label,
        note: a.note,
        evidence: (a.evidence ?? []).map((e: any) => {
          const s = span(ctx, e.path, e.line);
          return { path: s.path, line: s.start };
        }),
      };
      ctx.store.state.edges.push(edge);
      ctx.store.save();
      return edge;
    },
  },
  {
    name: 'remove_edge',
    description: 'Remove an asserted edge by id.',
    shape: { id: z.string() },
    run: ({ id }, { store }) => {
      const bare = id.replace(/^asserted:/, '');
      store.state.edges = store.state.edges.filter((e) => e.id !== bare);
      store.save();
      return { ok: true };
    },
  },

  // ---- points of interest ------------------------------------------------
  {
    name: 'add_poi',
    description: 'Mark a point of interest on a line. kind: entry, invariant, hazard, surprise, or your own word.',
    shape: { path: P, line: z.number().int(), kind: z.string(), note: z.string() },
    run: (a, ctx) => {
      const s = span(ctx, a.path, a.line);
      const poi = { id: newId(), path: s.path, line: s.start, kind: a.kind, note: a.note };
      ctx.store.state.pois.push(poi);
      ctx.store.save();
      return poi;
    },
  },
  {
    name: 'remove_poi',
    description: 'Remove a point of interest by id.',
    shape: { id: z.string() },
    run: ({ id }, { store }) => {
      store.state.pois = store.state.pois.filter((p) => p.id !== id);
      store.save();
      return { ok: true };
    },
  },
  {
    name: 'list_pois',
    description: 'All points of interest.',
    shape: {},
    run: (_a, { store }) => store.state.pois,
  },

  // ---- pointing ----------------------------------------------------------
  {
    name: 'show',
    description:
      'Point every following viewer at code: a file and line range, or a symbol by name. The note is shown beside the code.',
    shape: {
      path: P.optional(),
      start: z.number().int().optional(),
      end: z.number().int().optional(),
      symbol: z.string().optional().describe('Instead of path and lines: a symbol name, shown whole'),
      title: z.string().optional(),
      note: z.string().optional(),
    },
    run: async (a, ctx) => {
      let { path, start, end } = a;
      if (!path && a.symbol) {
        const hits = await ctx.intel.findSymbol(a.symbol, 5);
        const hit = hits.find((h) => h.name === a.symbol) ?? hits[0];
        if (!hit) throw new Error(`no symbol "${a.symbol}"`);
        // workspace/symbol gives only the name's line; the outline has the whole range.
        const flat: any[] = [];
        const walk = (s: any) => (flat.push(s), s.children?.forEach(walk));
        (await ctx.intel.outline(hit.path)).forEach(walk);
        const full = flat.find((s) => s.name === hit.name && s.line <= hit.line && hit.line <= s.endLine);
        path = hit.path;
        start = full?.line ?? hit.line;
        end = full?.endLine ?? hit.endLine;
      }
      if (!path) throw new Error('give path or symbol');
      const s = span(ctx, path, start, end);
      ctx.session.tour = null;
      ctx.session.setFocus({ kind: 'code', path: s.path, start: s.start, end: s.end, title: a.title, note: a.note }, ctx.actor);
      return { shown: `${s.path}:${s.start}-${s.end}`, viewers: ctx.session.viewers.size };
    },
  },
  {
    name: 'show_component',
    description: 'Point every following viewer at a component on the map (or the whole map if id is omitted).',
    shape: { id: z.string().optional(), title: z.string().optional(), note: z.string().optional() },
    run: (a, ctx) => {
      const id = a.id ? componentId(ctx, a.id) : undefined;
      ctx.session.tour = null;
      ctx.session.setFocus({ kind: 'map', component: id, title: a.title, note: a.note }, ctx.actor);
      return { shown: id ?? 'map', viewers: ctx.session.viewers.size };
    },
  },
  {
    name: 'show_trace',
    description:
      'Show a path through the code as a stack of excerpts in order (a request, a value, a call chain). Replaces the current trace.',
    shape: {
      title: z.string(),
      note: z.string().optional(),
      steps: z.array(
        z.object({
          path: P,
          start: z.number().int(),
          end: z.number().int(),
          label: z.string().optional().describe('What this step is, e.g. "handler"'),
          note: z.string().optional(),
        }),
      ),
    },
    run: (a, ctx) => {
      ctx.session.trace = {
        title: a.title,
        items: a.steps.map((st: any) => {
          const s = span(ctx, st.path, st.start, st.end);
          return { id: newId(), path: s.path, start: s.start, end: s.end, label: st.label, note: st.note };
        }),
      };
      ctx.session.tour = null;
      ctx.session.setFocus({ kind: 'trace', title: a.title, note: a.note }, ctx.actor);
      return { steps: ctx.session.trace.items.length };
    },
  },
  {
    name: 'trace_add',
    description: 'Append one excerpt to the current trace (the pinboard).',
    shape: { path: P, start: z.number().int(), end: z.number().int(), label: z.string().optional(), note: z.string().optional() },
    run: (a, ctx) => {
      const s = span(ctx, a.path, a.start, a.end);
      ctx.session.trace.items.push({ id: newId(), path: s.path, start: s.start, end: s.end, label: a.label, note: a.note });
      ctx.session.note(ctx.actor, 'pin', `${s.path}:${s.start}-${s.end}`);
      ctx.session.push();
      return { steps: ctx.session.trace.items.length };
    },
  },
  {
    name: 'trace_remove',
    description: 'Remove one excerpt from the trace by id, or all of them when id is omitted.',
    shape: { id: z.string().optional() },
    run: ({ id }, ctx) => {
      const t = ctx.session.trace;
      t.items = id ? t.items.filter((i) => i.id !== id) : [];
      if (!t.items.length) t.title = '';
      ctx.session.push();
      return { steps: t.items.length };
    },
  },

  // ---- tours -------------------------------------------------------------
  {
    name: 'tour_list',
    description: 'Saved tours with their stop titles.',
    shape: {},
    run: (_a, { store }) =>
      store.state.tours.map((t) => ({ id: t.id, title: t.title, summary: t.summary, commit: t.commit, stops: t.stops.map((s) => s.title) })),
  },
  {
    name: 'tour_get',
    description: 'One tour with every stop. `drifted` lists the stops (0-based) whose first line no longer matches the text recorded when the stop was made.',
    shape: { tour: z.string().describe('Tour id or title') },
    run: ({ tour }, ctx) => {
      const t = ctx.store.tour(tour);
      return { ...t, drifted: driftedStops(ctx, t.stops) };
    },
  },
  {
    name: 'tour_create',
    description: 'Start a new tour. Add stops with tour_add_stop.',
    shape: { title: z.string(), summary: z.string().optional() },
    run: ({ title, summary }, { store, repo }) => {
      const t = { id: store.newTourId(title), title, summary: summary ?? '', commit: repo.head, stops: [] as Stop[] };
      store.state.tours.push(t);
      store.save();
      return t;
    },
  },
  {
    name: 'tour_add_stop',
    description:
      'Add a stop to a tour: a code range (path, start, end) or a map component, with a title and a note that explains what to see there. index inserts before that position.',
    shape: {
      tour: z.string(),
      title: z.string(),
      note: z.string(),
      path: P.optional(),
      start: z.number().int().optional(),
      end: z.number().int().optional(),
      component: z.string().optional(),
      index: z.number().int().optional(),
    },
    run: (a, ctx) => {
      const t = ctx.store.tour(a.tour);
      const stop: Stop = { title: a.title, note: a.note };
      if (a.path) Object.assign(stop, span(ctx, a.path, a.start, a.end));
      else if (a.component) stop.component = componentId(ctx, a.component);
      if (a.index === undefined) t.stops.push(stop);
      else t.stops.splice(a.index, 0, stop);
      ctx.store.save();
      return { tour: t.id, stops: t.stops.length };
    },
  },
  {
    name: 'tour_remove_stop',
    description: 'Remove a stop by index, or the whole tour when index is omitted.',
    shape: { tour: z.string(), index: z.number().int().optional() },
    run: ({ tour, index }, { store, session }) => {
      const t = store.tour(tour);
      if (index === undefined) store.state.tours = store.state.tours.filter((x) => x !== t);
      else t.stops.splice(index, 1);
      if (session.tour?.id === t.id) session.tour = null;
      store.save();
      session.push();
      return { ok: true };
    },
  },
  {
    name: 'tour_goto',
    description: 'Go to a stop of a tour (0-based index). Every following viewer moves there.',
    shape: { tour: z.string(), index: z.number().int() },
    run: ({ tour, index }, ctx) => gotoStop(ctx, tour, index),
  },

  // ---- the viewers -------------------------------------------------------
  {
    name: 'get_view',
    description:
      "What the people in the session are looking at right now: each viewer's file, visible lines, cursor symbol, selected text and map selection, plus the current focus, tour position and recent navigation.",
    shape: {},
    run: (_a, { session }) => ({
      viewers: [...session.viewers.entries()].map(([id, v]) => ({ id, ...v, idleSeconds: Math.round((Date.now() - v.at) / 1000) })),
      focus: session.focus,
      tour: session.tour,
      trace: { title: session.trace.title, steps: session.trace.items.length },
      recent: session.log.slice(-15).map((l) => ({ ...l, secondsAgo: Math.round((Date.now() - l.at) / 1000) })),
    }),
  },
];

export const commandByName = new Map(commands.map((c) => [c.name, c]));

export async function runCommand(name: string, rawArgs: unknown, ctx: Ctx) {
  const cmd = commandByName.get(name);
  if (!cmd) throw new Error(`no command "${name}"`);
  const args = z.object(cmd.shape).parse(rawArgs ?? {});
  return await cmd.run(args, ctx);
}
