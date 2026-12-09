<script lang="ts">
  import { onMount } from 'svelte';
  import CodeView from './lib/CodeView.svelte';
  import MapView from './lib/MapView.svelte';
  import RightPanel from './lib/RightPanel.svelte';
  import SearchBox from './lib/SearchBox.svelte';
  import Sidebar from './lib/Sidebar.svelte';
  import TraceView from './lib/TraceView.svelte';
  import { APP_NAME } from '../../name';
  import { scope } from './lib/state.svelte';

  const COLS_KEY = `${APP_NAME}.cols`;

  let search: SearchBox;
  let failed = $state('');

  onMount(() => {
    scope.init().catch((e) => (failed = e.message));
    const key = (ev: KeyboardEvent) => {
      const mod = ev.metaKey || ev.ctrlKey;
      if (mod && (ev.key === 'p' || ev.key === 't')) {
        ev.preventDefault();
        search.focus();
      } else if ((ev.altKey && ev.key === 'ArrowLeft') || (mod && ev.key === '[')) {
        ev.preventDefault();
        scope.goBack();
      } else if ((ev.altKey && ev.key === 'ArrowRight') || (mod && ev.key === ']')) {
        ev.preventDefault();
        scope.goFwd();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // Column widths: drag the dividers, double-click one to reset. Remembered per browser.
  const DEFAULT = { left: 250, right: 360 };
  const LIMIT = { left: [150, 560], right: [240, 800] } as const;
  let cols = $state({ ...DEFAULT, ...JSON.parse(localStorage.getItem(COLS_KEY) ?? '{}') });
  let dragging = $state<'left' | 'right' | null>(null);
  function startDrag(side: 'left' | 'right', ev: PointerEvent) {
    dragging = side;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    ev.preventDefault();
  }
  function drag(ev: PointerEvent) {
    if (!dragging) return;
    const raw = dragging === 'left' ? ev.clientX : window.innerWidth - ev.clientX;
    const [lo, hi] = LIMIT[dragging];
    // never squeeze the centre below 320px
    const other = dragging === 'left' ? cols.right : cols.left;
    cols[dragging] = Math.round(Math.max(lo, Math.min(hi, raw, window.innerWidth - other - 330)));
  }
  function endDrag() {
    if (!dragging) return;
    dragging = null;
    localStorage.setItem(COLS_KEY, JSON.stringify(cols));
  }
  function resetCol(side: 'left' | 'right') {
    cols[side] = DEFAULT[side];
    localStorage.setItem(COLS_KEY, JSON.stringify(cols));
  }
  function nudge(side: 'left' | 'right', ev: KeyboardEvent) {
    const step = ev.key === 'ArrowLeft' ? -20 : ev.key === 'ArrowRight' ? 20 : 0;
    if (!step) return;
    ev.preventDefault();
    const [lo, hi] = LIMIT[side];
    cols[side] = Math.max(lo, Math.min(hi, cols[side] + (side === 'left' ? step : -step)));
    localStorage.setItem(COLS_KEY, JSON.stringify(cols));
  }

  const pinSpan = $derived.by(() => {
    if (!scope.path) return null;
    if (scope.selection) return { path: scope.selection.path, start: scope.selection.start, end: scope.selection.end };
    if (scope.mark) return { path: scope.path, start: scope.mark.start, end: scope.mark.end };
    return null;
  });
  const here = $derived(scope.cursor ?? { line: 1, col: 1 });
</script>

<div class="app" class:dragging style:--left="{cols.left}px" style:--right="{cols.right}px">
  <header>
    <span class="name">{scope.info?.name ?? APP_NAME}</span>
    {#if scope.info}
      <span class="data dim">{scope.info.branch} @ {scope.info.head}</span>
      {#if scope.info.dirty}<span class="data warn">uncommitted changes</span>{/if}
    {/if}
    <nav>
      <button class="pill" class:on={scope.centre === 'map'} onclick={() => scope.setCentre('map')}>Map</button>
      <button class="pill" class:on={scope.centre === 'code'} onclick={() => scope.setCentre('code')}>Code</button>
      <button class="pill" class:on={scope.centre === 'trace'} onclick={() => scope.setCentre('trace')}>
        Trace <span class="data faint">{scope.trace.items.length}</span>
      </button>
    </nav>
    <SearchBox bind:this={search} />
    <span class="spacer"></span>
    {#if !scope.connected}<span class="data warn">disconnected from server</span>{/if}
    <label class="follow caption" title="When on, this view moves wherever the agent points">
      <input type="checkbox" bind:checked={scope.follow} onchange={() => scope.report()} />
      Follow the agent
    </label>
  </header>

  <Sidebar />
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="divider"
    role="separator"
    aria-orientation="vertical"
    aria-label="Resize the left column"
    aria-valuenow={cols.left}
    tabindex="0"
    class:active={dragging === 'left'}
    onpointerdown={(e) => startDrag('left', e)}
    onpointermove={drag}
    onpointerup={endDrag}
    onpointercancel={endDrag}
    ondblclick={() => resetCol('left')}
    onkeydown={(e) => nudge('left', e)}
  ></div>

  <main>
    {#if failed}
      <p class="body-sm warn pad">Could not load: {failed}</p>
    {/if}
    <div class="pane" class:hidden={scope.centre !== 'map'}><MapView /></div>
    <div class="pane code" class:hidden={scope.centre !== 'code'}>
      <div class="crumbs">
        <button class="pill" disabled={!scope.canBack} onclick={() => scope.goBack()} title="Back (⌥←)">Back</button>
        <button class="pill" disabled={!scope.canFwd} onclick={() => scope.goFwd()} title="Forward (⌥→)">Forward</button>
        <span class="data path">
          {#if scope.path}
            <span class="ellipsis dir">{scope.path.slice(0, scope.path.lastIndexOf('/') + 1)}</span><span class="base">{scope.path.slice(scope.path.lastIndexOf('/') + 1)}</span>
          {:else}No file open{/if}
        </span>
        {#if scope.path}
          <button class="pill" onclick={() => scope.definition(here)} title="F12, or ⌘-click a symbol">Definition</button>
          <button class="pill" onclick={() => scope.listing('references', 'Usages', here)} title="⇧F12">Usages</button>
          <button class="pill" onclick={() => scope.listing('callers', 'Callers', here)}>Callers</button>
          <button class="pill" onclick={() => scope.listing('implementations', 'Implementations', here)}>Implementations</button>
          <button class="pill" disabled={!pinSpan} onclick={() => pinSpan && scope.pin(pinSpan)} title="Add the selected lines to the trace">Pin</button>
        {/if}
      </div>
      <div class="editor"><CodeView /></div>
    </div>
    <div class="pane" class:hidden={scope.centre !== 'trace'}><TraceView /></div>
  </main>

  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="divider"
    role="separator"
    aria-orientation="vertical"
    aria-label="Resize the right column"
    aria-valuenow={cols.right}
    tabindex="0"
    class:active={dragging === 'right'}
    onpointerdown={(e) => startDrag('right', e)}
    onpointermove={drag}
    onpointerup={endDrag}
    onpointercancel={endDrag}
    ondblclick={() => resetCol('right')}
    onkeydown={(e) => nudge('right', e)}
  ></div>
  <RightPanel />
</div>

<style>
  .app {
    display: grid;
    /* in a narrow window the side columns give way before the centre does */
    grid-template-columns: min(var(--left), 26%) 5px minmax(0, 1fr) 5px min(var(--right), 38%);
    grid-template-rows: 46px minmax(0, 1fr);
    height: 100%;
  }
  .app.dragging {
    cursor: col-resize;
    user-select: none;
  }
  .app > :global(aside) {
    min-width: 0;
    overflow: hidden;
  }
  .divider {
    cursor: col-resize;
    background: var(--line);
    background-clip: content-box;
    padding: 0 2px;
    touch-action: none;
    z-index: 5;
  }
  .divider:hover,
  .divider.active,
  .divider:focus-visible {
    background: var(--ink-faint);
    background-clip: border-box;
    outline: none;
  }
  header {
    grid-column: 1 / -1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: 0 var(--space-3);
    border-bottom: 1px solid var(--line);
    background: var(--bg-2);
  }
  .name {
    font: 700 18px/1 var(--font-display);
  }
  nav {
    display: flex;
    gap: 6px;
    margin-left: var(--space-3);
  }
  .spacer {
    flex: 1;
  }
  .warn {
    color: var(--alarm);
  }
  .follow {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ink-dim);
    cursor: pointer;
    white-space: nowrap;
  }
  .follow input {
    accent-color: var(--ember);
    margin: 0;
  }
  main {
    position: relative;
    min-width: 0;
    min-height: 0;
  }
  .pane {
    position: absolute;
    inset: 0;
  }
  .pane.hidden {
    visibility: hidden;
    pointer-events: none;
  }
  .code {
    display: flex;
    flex-direction: column;
  }
  .crumbs {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px var(--space-2);
    border-bottom: 1px solid var(--line);
    overflow-x: auto;
  }
  .path {
    flex: 1;
    display: flex;
    color: var(--ink-dim);
    padding: 0 var(--space-2);
    min-width: 140px;
  }
  .base {
    color: var(--ink);
    white-space: nowrap;
  }
  .crumbs .pill {
    padding: 0 10px;
    flex: none;
  }
  .editor {
    flex: 1;
    min-height: 0;
  }
  .pad {
    padding: var(--space-3);
  }
</style>
