<script lang="ts">
  import dagre from '@dagrejs/dagre';
  import { untrack } from 'svelte';
  import { LANG_NAMES, scope, type Edge } from './state.svelte';

  type Source = Edge['source'];
  const SOURCES: { id: Source; name: string }[] = [
    { id: 'import', name: 'Import' },
    { id: 'path', name: 'Path in a script or config' },
    { id: 'doc', name: 'Mention in Markdown' },
    { id: 'asserted', name: 'Asserted by the agent' },
  ];
  const RANK: Source[] = ['doc', 'path', 'import', 'asserted'];
  let shown = $state<Record<Source, boolean>>({ import: true, path: true, doc: false, asserted: true });

  const NOT_CODE = new Set(['lock', 'json', 'none', 'svg', 'txt', 'csv', 'list', 'gitignore']);
  const W = 208;
  const nodeH = (summary?: string) => (summary ? 84 : 46);

  type Pair = { hub?: boolean; key: string; from: string; to: string; source: Source; count: number; label?: string; d: string; mid: { x: number; y: number } };

  type Box = { x: number; y: number; h: number };
  /** Point where the segment from the centre of `a` to the centre of `b` leaves box `b`'s border. */
  function clip(a: Box, b: Box) {
    const ax = a.x + W / 2, ay = a.y + a.h / 2, bx = b.x + W / 2, by = b.y + b.h / 2;
    const dx = ax - bx, dy = ay - by;
    const t = Math.min(dx ? W / 2 / Math.abs(dx) : Infinity, dy ? b.h / 2 / Math.abs(dy) : Infinity);
    return { x: bx + dx * t, y: by + dy * t };
  }

  const layout = $derived.by(() => {
    const comps = scope.map.components;
    const ids = new Set(comps.map((c) => c.id));
    const pairs = new Map<string, Omit<Pair, 'd' | 'mid'>>();
    const neighbours = new Map<string, Set<string>>();
    for (const e of scope.map.edges) {
      if (!shown[e.source] || !ids.has(e.from) || !ids.has(e.to)) continue;
      const key = `${e.from}>${e.to}`;
      const p = pairs.get(key);
      if (!p) pairs.set(key, { key, from: e.from, to: e.to, source: e.source, count: e.count, label: e.label });
      else {
        p.count += e.count;
        if (RANK.indexOf(e.source) > RANK.indexOf(p.source)) p.source = e.source;
        p.label ??= e.label;
      }
      for (const [x, y] of [[e.from, e.to], [e.to, e.from]]) {
        if (!neighbours.has(x)) neighbours.set(x, new Set());
        neighbours.get(x)!.add(y);
      }
    }
    // A hub touches most components (a shared library, the repo's root scripts). Its
    // edges would bury the rest, so they are drawn only when it or a neighbour is selected.
    const hubs = new Set(comps.filter((c) => (neighbours.get(c.id)?.size ?? 0) >= Math.max(8, comps.length * 0.6)).map((c) => c.id));
    const laid = [...pairs.values()].filter((p) => !hubs.has(p.from) && !hubs.has(p.to));
    const connected = new Set(laid.flatMap((p) => [p.from, p.to]));

    const g = new dagre.graphlib.Graph();
    g.setGraph({ rankdir: 'LR', nodesep: 16, ranksep: 70, marginx: 0, marginy: 0 });
    g.setDefaultEdgeLabel(() => ({}));
    for (const c of comps) if (connected.has(c.id)) g.setNode(c.id, { width: W, height: nodeH(c.summary) });
    for (const p of laid) g.setEdge(p.from, p.to);
    dagre.layout(g);
    const gw = Math.max(g.graph().width ?? 0, 4 * (W + 16));
    const gh = g.graph().height ?? 0;

    const M = 28;
    const pos = new Map<string, Box>();
    const bands: { y: number; text: string }[] = [];
    let y = M;
    const row = (list: typeof comps, text: string) => {
      if (!list.length) return;
      bands.push({ y: y + 4, text });
      y += 22;
      const per = Math.max(1, Math.floor((gw + 16) / (W + 16)));
      let rowH = 0;
      list.forEach((c, i) => {
        if (i > 0 && i % per === 0) {
          y += rowH + 16;
          rowH = 0;
        }
        const h = nodeH(c.summary);
        rowH = Math.max(rowH, h);
        pos.set(c.id, { x: M + (i % per) * (W + 16), y, h });
      });
      y += rowH + 44;
    };
    row(comps.filter((c) => hubs.has(c.id)), 'Connected to most components · edges drawn when selected');
    const gy = y;
    for (const c of comps) {
      if (!connected.has(c.id)) continue;
      const n = g.node(c.id);
      pos.set(c.id, { x: M + n.x - W / 2, y: gy + n.y - n.height / 2, h: n.height });
    }
    if (gh) y += gh + 44;
    row(comps.filter((c) => !hubs.has(c.id) && !connected.has(c.id)), 'No edges of the kinds shown');

    const nodes = comps.map((c) => {
      const top = Object.entries(c.langs)
        .filter(([ext]) => !NOT_CODE.has(ext))
        .sort((a, b) => b[1] - a[1])[0]?.[0];
      return { c, ...pos.get(c.id)!, lang: top ? (LANG_NAMES[top] ?? top) : '', hub: hubs.has(c.id) };
    });
    const edges: Pair[] = [...pairs.values()].map((p) => {
      if (hubs.has(p.from) || hubs.has(p.to)) {
        const a = clip(pos.get(p.to)!, pos.get(p.from)!);
        const b = clip(pos.get(p.from)!, pos.get(p.to)!);
        return { ...p, hub: true, d: `M${a.x},${a.y} L${b.x},${b.y}`, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      }
      const pts: { x: number; y: number }[] = g.edge(p.from, p.to).points.map((q: any) => ({ x: q.x + M, y: q.y + gy }));
      let d = `M${pts[0].x},${pts[0].y}`;
      for (let i = 1; i < pts.length - 1; i++) {
        const lastSeg = i === pts.length - 2;
        const ex = lastSeg ? pts[i + 1].x : (pts[i].x + pts[i + 1].x) / 2;
        const ey = lastSeg ? pts[i + 1].y : (pts[i].y + pts[i + 1].y) / 2;
        d += ` Q${pts[i].x},${pts[i].y} ${ex},${ey}`;
      }
      if (pts.length === 2) d += ` L${pts[1].x},${pts[1].y}`;
      return { ...p, hub: false, d, mid: pts[Math.floor(pts.length / 2)] };
    });
    return { nodes, edges, bands, width: gw + 2 * M, height: y };
  });

  // pan and zoom
  let box: HTMLDivElement;
  let k = $state(1);
  let tx = $state(0);
  let ty = $state(0);
  let fitted = '';
  $effect(() => {
    const sig = `${layout.width}x${layout.height}`;
    if (!box || sig === fitted) return;
    fitted = sig;
    const r = box.getBoundingClientRect();
    k = Math.max(0.7, Math.min(1, r.width / layout.width, r.height / layout.height));
    tx = Math.max(0, (r.width - layout.width * k) / 2);
    ty = 0;
  });
  // Bring the selected component into view when it is off screen (an agent may have chosen it).
  $effect(() => {
    const id = scope.component ?? scope.edgePair?.from;
    const visible = scope.centre === 'map';
    const n = id ? layout.nodes.find((x) => x.c.id === id) : undefined;
    if (!n || !box || !visible) return;
    untrack(() => {
      const r = box.getBoundingClientRect();
      const sx = tx + n.x * k;
      const sy = ty + n.y * k;
      if (sx < 20 || sx + W * k > r.width - 20) tx = r.width / 2 - (n.x + W / 2) * k;
      if (sy < 20 || sy + n.h * k > r.height - 20) ty = r.height / 2 - (n.y + n.h / 2) * k;
    });
  });
  function wheel(ev: WheelEvent) {
    ev.preventDefault();
    const r = box.getBoundingClientRect();
    const px = ev.clientX - r.left;
    const py = ev.clientY - r.top;
    if (ev.ctrlKey || ev.metaKey) {
      const nk = Math.min(2.5, Math.max(0.2, k * Math.exp(-ev.deltaY * 0.01)));
      tx = px - ((px - tx) * nk) / k;
      ty = py - ((py - ty) * nk) / k;
      k = nk;
    } else {
      tx -= ev.deltaX;
      ty -= ev.deltaY;
    }
  }
  let drag: { x: number; y: number; moved: boolean } | null = null;
  function down(ev: PointerEvent) {
    if (ev.button !== 0) return;
    drag = { x: ev.clientX, y: ev.clientY, moved: false };
  }
  function move(ev: PointerEvent) {
    if (!drag) return;
    const dx = ev.clientX - drag.x;
    const dy = ev.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    drag.moved = true;
    tx += dx;
    ty += dy;
    drag.x = ev.clientX;
    drag.y = ev.clientY;
  }
  function up() {
    const moved = drag?.moved;
    drag = null;
    return moved;
  }
  function bgClick() {
    scope.component = null;
    scope.edgePair = null;
    scope.report();
  }
  function pick(id: string) {
    scope.component = id;
    scope.edgePair = null;
    scope.report();
  }

  const sel = $derived(scope.component);
  const selPair = $derived(scope.edgePair);
  const focused = $derived(scope.focus?.kind === 'map' ? scope.focus.component : undefined);
  const near = $derived.by(() => {
    const s = new Set<string>();
    if (sel) {
      s.add(sel);
      for (const e of layout.edges) {
        if (e.from === sel) s.add(e.to);
        if (e.to === sel) s.add(e.from);
      }
    }
    if (selPair) {
      s.add(selPair.from);
      s.add(selPair.to);
    }
    return s;
  });
  const lit = (e: Pair) =>
    (sel && (e.from === sel || e.to === sel)) || (selPair && e.from === selPair.from && e.to === selPair.to);
  const anySel = $derived(!!sel || !!selPair);
</script>

<div class="map">
  <div class="legend">
    <span class="label">Edges</span>
    {#each SOURCES as s (s.id)}
      {@const n = scope.map.edges.filter((e) => e.source === s.id).length}
      <label class="caption" class:off={!shown[s.id]}>
        <input type="checkbox" bind:checked={shown[s.id]} />
        <svg width="30" height="8" class="edge {s.id}"><path class="line" d="M0,4 L30,4" /></svg>
        {s.name}
        <span class="data faint">{n}</span>
      </label>
    {/each}
  </div>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="canvas"
    bind:this={box}
    onwheel={wheel}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={() => {
      if (!up()) return;
    }}
    onpointerleave={up}
  >
    <svg width="100%" height="100%">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,1 L9,5 L0,9" fill="none" stroke="context-stroke" stroke-width="1.4" />
        </marker>
      </defs>
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <rect width="100%" height="100%" fill="transparent" onclick={bgClick} />
      <g transform="translate({tx},{ty}) scale({k})">
        {#each layout.bands as b}
          <text class="band" x="28" y={b.y + 8}>{b.text}</text>
        {/each}
        {#each layout.edges.filter((e) => !e.hub || lit(e)) as e (e.key)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <g
            class="edge {e.source}"
            class:lit={lit(e)}
            class:dimmed={anySel && !lit(e)}
            onclick={() => {
              scope.edgePair = { from: e.from, to: e.to };
              scope.component = null;
            }}
          >
            <path class="hit" d={e.d} />
            <path class="line" d={e.d} marker-end="url(#arrow)" />
            {#if e.source === 'asserted' && e.label}
              <text x={e.mid.x} y={e.mid.y - 5} text-anchor="middle">{e.label}</text>
            {/if}
          </g>
        {/each}
        {#each layout.nodes as n (n.c.id)}
          <foreignObject x={n.x} y={n.y} width={W} height={n.h}>
            <button
              class="node"
              class:sel={sel === n.c.id}
              class:focus={focused === n.c.id}
              class:dimmed={anySel && !near.has(n.c.id)}
              onclick={() => pick(n.c.id)}
              ondblclick={() => scope.setCentre('code')}
            >
              <span class="control ellipsis">{n.c.id}</span>
              <span class="data faint ellipsis">
                {n.c.files} files{n.lang ? ` · ${n.lang}` : ''}{n.c.host ? ` · ${n.c.host}` : ''}
              </span>
              {#if n.c.summary}<span class="caption dim sum">{n.c.summary.replace(/[`*]/g, '')}</span>{/if}
            </button>
          </foreignObject>
        {/each}
      </g>
    </svg>
  </div>

</div>

<style>
  .map {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .canvas {
    flex: 1;
    min-height: 0;
    cursor: grab;
    touch-action: none;
  }
  .edge .line {
    fill: none;
    stroke: var(--ink-faint);
    stroke-width: 1;
  }
  .edge .hit {
    fill: none;
    stroke: transparent;
    stroke-width: 12;
    cursor: pointer;
  }
  .edge.import .line {
    stroke: var(--ink-dim);
    stroke-width: 1.5;
  }
  .edge.doc .line {
    stroke-dasharray: 1 4;
    stroke-linecap: round;
  }
  .edge.asserted .line {
    stroke: var(--ink-dim);
    stroke-width: 1.5;
    stroke-dasharray: 7 4;
  }
  .edge.lit .line {
    stroke: var(--ink);
    stroke-width: 2;
  }
  .edge.dimmed {
    opacity: 0.18;
  }
  .band {
    font: 600 11px var(--font-mono);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    fill: var(--ink-faint);
  }
  .edge text {
    font: 600 11px var(--font-mono);
    fill: var(--ink-dim);
    paint-order: stroke;
    stroke: var(--bg);
    stroke-width: 4px;
  }
  .node {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    width: 100%;
    height: 100%;
    padding: 6px 12px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
  }
  .node:hover {
    background: var(--surface-2);
  }
  .node.sel {
    border-color: var(--ink);
  }
  .node.focus {
    border-color: var(--accent);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .node.dimmed {
    opacity: 0.4;
  }
  .sum {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .legend {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px var(--space-4);
    padding: 9px var(--space-3);
    border-bottom: 1px solid var(--line);
  }
  .legend label {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    cursor: pointer;
  }
  .legend label.off {
    color: var(--ink-faint);
  }
  .legend input {
    accent-color: var(--ink-dim);
    margin: 0;
  }
</style>
