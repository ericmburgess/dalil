<script lang="ts">
  import { LANG_NAMES, renderNote, scope, type Edge, type Sym } from './state.svelte';

  const SOURCE_NAMES: Record<Edge['source'], string> = {
    import: 'Import',
    path: 'Path in a script or config',
    doc: 'Mention in Markdown',
    asserted: 'Asserted by the agent',
  };

  const tour = $derived(scope.tour ? scope.tourById(scope.tour.id) : undefined);
  const focusLoc = $derived.by(() => {
    const f = scope.focus;
    if (!f) return '';
    if (f.kind === 'code') return `${f.path}:${f.start}${f.end > f.start ? '–' + f.end : ''}`;
    if (f.kind === 'map') return f.component ? `Map: ${f.component}` : 'Map';
    return 'Trace';
  });
  // re-evaluated whenever the viewer moves
  const away = $derived((scope.centre, scope.path, scope.mark, scope.component, !scope.atFocus()));

  const comp = $derived(scope.map.components.find((c) => c.id === scope.component));
  const compEdges = $derived.by(() => {
    const id = scope.component;
    const group = (dir: 'from' | 'to') => {
      const other = dir === 'from' ? 'to' : 'from';
      const m = new Map<string, { id: string; count: number; sources: Set<string> }>();
      for (const e of scope.map.edges) {
        if (e[dir] !== id) continue;
        const g = m.get(e[other]) ?? { id: e[other], count: 0, sources: new Set() };
        g.count += e.count;
        g.sources.add(e.source);
        m.set(e[other], g);
      }
      return [...m.values()].sort((a, b) => b.count - a.count);
    };
    return { out: group('from'), in: group('to') };
  });
  const compFiles = $derived(
    scope.component
      ? scope.files.filter((f) =>
          scope.component === '(root)' ? !f.includes('/') : f.startsWith(scope.component + '/'),
        )
      : [],
  );
  const pairEdges = $derived(
    scope.edgePair ? scope.map.edges.filter((e) => e.from === scope.edgePair!.from && e.to === scope.edgePair!.to) : [],
  );
  const filePois = $derived(scope.pois.filter((p) => p.path === scope.path));

  let showIn = $state(false);
  let showOut = $state(false);
  const grouped = $derived.by(() => {
    const m = new Map<string, NonNullable<typeof scope.results>['items']>();
    for (const it of scope.results?.items ?? []) m.set(it.path, [...(m.get(it.path) ?? []), it]);
    return [...m.entries()];
  });
</script>

{#snippet sym(s: Sym, depth: number)}
  <button class="row body-sm" style:padding-left="{8 + depth * 12}px" onclick={() => scope.open(s.path, { start: s.line, end: s.endLine, history: false })}>
    <span class="mono ellipsis">{s.name}</span>
    <span class="caption faint kind">{s.kind}</span>
  </button>
  {#each s.children ?? [] as c}{@render sym(c, depth + 1)}{/each}
{/snippet}

{#snippet refList(refs: { from: string; to: string; line: number; text: string }[], key: 'from' | 'to')}
  {#each refs as r}
    <button class="row ev" onclick={() => scope.open(r.from, { start: r.line })}>
      <span class="data dim ellipsis">{key === 'from' ? `${r.from}:${r.line}` : r.to}</span>
      <span class="mono caption faint ellipsis">{r.text}</span>
    </button>
  {/each}
{/snippet}

<aside>
  {#if scope.focus}
    <section class="focus">
      <div class="top">
        <span class="label ellipsis" title={tour?.title}>{tour ? tour.title : 'Agent focus'}</span>
        {#if tour && scope.tour}
          <span class="nav">
            <button class="pill" disabled={scope.tour.index === 0} onclick={() => scope.gotoStop(tour.id, scope.tour!.index - 1)}>Previous</button>
            <button class="pill" disabled={scope.tour.index >= tour.stops.length - 1} onclick={() => scope.gotoStop(tour.id, scope.tour!.index + 1)}>Next</button>
          </span>
        {/if}
      </div>
      {#if scope.focus.title}<h2 class="heading">{scope.focus.title}</h2>{/if}
      {#if scope.focus.note}<div class="note">{@html renderNote(scope.focus.note)}</div>{/if}
      <button class="data loc" class:away onclick={() => scope.goToFocus()}>
        {away ? 'Go to ' : ''}{focusLoc}
      </button>
    </section>
  {/if}

  <div class="scroll">
    {#if scope.error}<p class="body-sm err">Error: {scope.error}</p>{/if}

    {#if scope.centre === 'code'}
      {#if scope.results}
        <section>
          <div class="top">
            <span class="label">{scope.results.title} <span class="data">{scope.results.items.length}</span></span>
            <button class="caption faint" onclick={() => (scope.results = null)}>Close</button>
          </div>
          {#if scope.results.note}<p class="body-sm dim">{scope.results.note}</p>{/if}
          {#each grouped as [path, items]}
            <div class="data dim file ellipsis">{path}</div>
            {#each items as it}
              <button class="row ev" onclick={() => scope.open(it.path, { start: it.line })}>
                <span class="data faint">{it.line}{it.container ? ` · ${it.container}` : ''}</span>
                <span class="mono caption ellipsis">{it.text ?? ''}</span>
              </button>
            {/each}
          {/each}
        </section>
      {:else if scope.path}
        {#if filePois.length}
          <section>
            <span class="label">Points in this file</span>
            {#each filePois as p (p.id)}
              <button class="row ev" onclick={() => scope.open(p.path, { start: p.line })}>
                <span class="data dim">{p.kind} · line {p.line}</span>
                <span class="body-sm">{p.note}</span>
              </button>
            {/each}
          </section>
        {/if}
        <section>
          <span class="label">Outline</span>
          {#if scope.outline.length === 0}<p class="body-sm faint">No symbols.</p>{/if}
          {#each scope.outline as s}{@render sym(s, 0)}{/each}
        </section>
        <section>
          <button class="top" onclick={() => (showIn = !showIn)}>
            <span class="label">Referenced by <span class="data">{scope.refs.in.length}</span></span>
            <span class="caption faint">{showIn ? 'Hide' : 'Show'}</span>
          </button>
          {#if showIn}{@render refList(scope.refs.in, 'from')}{/if}
          <button class="top" onclick={() => (showOut = !showOut)}>
            <span class="label">Refers to <span class="data">{scope.refs.out.length}</span></span>
            <span class="caption faint">{showOut ? 'Hide' : 'Show'}</span>
          </button>
          {#if showOut}{@render refList(scope.refs.out, 'to')}{/if}
        </section>
      {/if}
    {:else if scope.centre === 'map'}
      {#if scope.edgePair}
        <section>
          <h2 class="heading">{scope.edgePair.from} → {scope.edgePair.to}</h2>
          {#each pairEdges as e (e.id)}
            <div class="top">
              <span class="label">{SOURCE_NAMES[e.source]} <span class="data">{e.count}</span></span>
            </div>
            {#if e.label}<p class="body-sm">{e.label}</p>{/if}
            {#if e.note}<div class="note">{@html renderNote(e.note)}</div>{/if}
            {#if e.source === 'asserted' && e.evidence.length === 0}
              <p class="body-sm dim">No evidence lines given.</p>
            {/if}
            {#each e.evidence as ev}
              <button class="row ev" onclick={() => scope.open(ev.path, { start: ev.line })}>
                <span class="data dim ellipsis">{ev.path}:{ev.line}</span>
                <span class="mono caption faint ellipsis">{ev.text}</span>
              </button>
            {/each}
            {#if e.count > e.evidence.length && e.source !== 'asserted'}
              <p class="caption faint">First {e.evidence.length} of {e.count} lines.</p>
            {/if}
          {/each}
        </section>
      {:else if comp}
        <section>
          <h2 class="heading">{comp.id}</h2>
          {#if comp.summary}<div class="note">{@html renderNote(comp.summary)}</div>{/if}
          <p class="data dim facts">
            {comp.files} files · {comp.lines.toLocaleString()} lines{comp.kind ? ` · ${comp.kind}` : ''}{comp.host ? ` · runs on ${comp.host}` : ''}
          </p>
          <table class="data">
            <tbody>
              {#each Object.entries(comp.langs).sort((a, b) => b[1] - a[1]).slice(0, 5) as [ext, n]}
                <tr><td class="dim">{LANG_NAMES[ext] ?? ext}</td><td class="num">{n.toLocaleString()}</td></tr>
              {/each}
            </tbody>
          </table>
        </section>
        {#each [['Points to', compEdges.out, 'out'], ['Pointed to by', compEdges.in, 'in']] as const as [title, list, dir]}
          <section>
            <span class="label">{title} <span class="data">{list.length}</span></span>
            {#each list as g}
              <button
                class="row body-sm"
                onclick={() => (scope.edgePair = dir === 'out' ? { from: comp.id, to: g.id } : { from: g.id, to: comp.id })}
              >
                <span class="ellipsis">{g.id}</span>
                <span class="caption faint kind">{[...g.sources].join(', ')} · {g.count}</span>
              </button>
            {/each}
          </section>
        {/each}
        <section>
          <span class="label">Files <span class="data">{compFiles.length}</span></span>
          {#each compFiles.slice(0, 60) as f}
            <button class="row body-sm" onclick={() => scope.open(f)}>
              <span class="mono ellipsis">{comp.id === '(root)' ? f : f.slice(comp.id.length + 1)}</span>
            </button>
          {/each}
          {#if compFiles.length > 60}<p class="caption faint">First 60 of {compFiles.length}; the Files tab has all of them.</p>{/if}
        </section>
      {:else}
        <section>
          <p class="body-sm dim">
            {scope.map.components.length} components, one per top-level directory. Select a component or an edge to see what
            it is made of. Scroll to pan; pinch or ⌘-scroll to zoom.
          </p>
        </section>
      {/if}
    {/if}
  </div>
</aside>

<style>
  aside {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
    background: var(--bg-2);
  }
  .scroll {
    flex: 1;
    overflow: hidden auto;
  }
  section {
    min-width: 0;
  }
  section {
    padding: var(--space-3);
    border-bottom: 1px solid var(--line);
  }
  .focus {
    flex: none;
    background: var(--surface);
    box-shadow: inset 3px 0 0 var(--accent);
    max-height: 55%;
    overflow: auto;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    gap: var(--space-2);
    min-height: 28px;
  }
  .nav {
    flex: none;
    display: flex;
    gap: 6px;
  }
  h2 {
    margin: var(--space-2) 0;
  }
  .loc {
    margin-top: var(--space-2);
    color: var(--ink-dim);
    word-break: break-all;
  }
  .loc:hover,
  .loc.away {
    color: var(--ink);
    text-decoration: underline;
  }
  .kind {
    margin-left: auto;
    flex: none;
  }
  .ev {
    flex-direction: column;
    align-items: stretch;
    gap: 3px;
    padding: 5px var(--space-2);
  }
  .file {
    margin: var(--space-2) 0 2px;
  }
  .facts {
    margin: var(--space-2) 0;
  }
  table {
    border-collapse: collapse;
  }
  td {
    padding: 2px 14px 2px 0;
  }
  .num {
    text-align: right;
  }
  .err {
    color: var(--warn);
    padding: var(--space-3);
    margin: 0;
  }
  p {
    margin: var(--space-2) 0 0;
  }
  .label.ellipsis {
    line-height: 1.4;
  }
  .label .data {
    letter-spacing: 0;
    margin-left: 4px;
  }
</style>
