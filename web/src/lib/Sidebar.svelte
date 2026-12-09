<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity';
  import { scope } from './state.svelte';

  type Dir = { name: string; path: string; dirs: Dir[]; files: { name: string; path: string }[] };
  let tab = $state<'files' | 'tours' | 'points'>('files');
  const open = new SvelteSet<string>();
  let openTour = $state<string | null>(null);

  const tree = $derived.by(() => {
    const root: Dir = { name: '', path: '', dirs: [], files: [] };
    const index = new Map<string, Dir>([['', root]]);
    for (const f of scope.files) {
      const segs = f.split('/');
      let cur = root;
      for (let i = 0; i < segs.length - 1; i++) {
        const p = segs.slice(0, i + 1).join('/');
        let d = index.get(p);
        if (!d) {
          d = { name: segs[i], path: p, dirs: [], files: [] };
          index.set(p, d);
          cur.dirs.push(d);
        }
        cur = d;
      }
      cur.files.push({ name: segs[segs.length - 1], path: f });
    }
    return root;
  });

  // keep the open file visible in the tree
  $effect(() => {
    const segs = scope.path.split('/');
    for (let i = 1; i < segs.length; i++) open.add(segs.slice(0, i).join('/'));
  });
  $effect(() => {
    if (scope.tour) {
      openTour = scope.tour.id;
    }
  });

  const toggle = (p: string) => (open.has(p) ? open.delete(p) : open.add(p));
</script>

{#snippet dir(d: Dir, depth: number)}
  {#each d.dirs as sub (sub.path)}
    <button class="row body-sm" style:padding-left="{8 + depth * 14}px" onclick={() => toggle(sub.path)}>
      <span class="tw" class:open={open.has(sub.path)}>›</span>
      <span class="ellipsis">{sub.name}</span>
    </button>
    {#if open.has(sub.path)}{@render dir(sub, depth + 1)}{/if}
  {/each}
  {#each d.files as f (f.path)}
    <button
      class="row body-sm file"
      class:current={scope.path === f.path}
      style:padding-left="{8 + depth * 14 + 14}px"
      onclick={() => scope.open(f.path)}
    >
      <span class="ellipsis">{f.name}</span>
    </button>
  {/each}
{/snippet}

<aside>
  <div class="tabs">
    <button class="pill" class:on={tab === 'files'} onclick={() => (tab = 'files')}>Files</button>
    <button class="pill" class:on={tab === 'tours'} onclick={() => (tab = 'tours')}>
      Tours <span class="data faint">{scope.tours.length}</span>
    </button>
    <button class="pill" class:on={tab === 'points'} onclick={() => (tab = 'points')}>
      Points <span class="data faint">{scope.pois.length}</span>
    </button>
  </div>
  <div class="body">
    {#if tab === 'files'}
      {@render dir(tree, 0)}
    {:else if tab === 'tours'}
      {#if scope.tours.length === 0}
        <p class="body-sm dim pad">No tours yet. Ask the agent for one.</p>
      {/if}
      {#each scope.tours as t (t.id)}
        <button class="row tour" onclick={() => (openTour = openTour === t.id ? null : t.id)}>
          <span class="tw" class:open={openTour === t.id}>›</span>
          <span class="control ellipsis">{t.title}</span>
          <span class="data faint">{t.stops.length}</span>
        </button>
        {#if openTour === t.id}
          {#if t.summary}<p class="caption dim pad">{t.summary}</p>{/if}
          {#if t.drifted.length}
            <p class="caption pad warn">
              {t.drifted.length} of {t.stops.length} stops no longer match the lines they were written for (written at {t.commit}).
            </p>
          {/if}
          {#each t.stops as s, i (i)}
            <button
              class="row body-sm stop"
              class:current={scope.tour?.id === t.id && scope.tour.index === i}
              onclick={() => scope.gotoStop(t.id, i)}
            >
              <span class="data faint n">{i + 1}</span>
              <span class="ellipsis">{s.title}</span>
              {#if t.drifted.includes(i)}<span class="caption warn moved">moved</span>{/if}
            </button>
          {/each}
        {/if}
      {/each}
    {:else}
      {#if scope.pois.length === 0}
        <p class="body-sm dim pad">No points of interest marked.</p>
      {/if}
      {#each scope.pois as p (p.id)}
        <button class="row poi" onclick={() => scope.open(p.path, { start: p.line })}>
          <span class="label">{p.kind}</span>
          <span class="body-sm">{p.note}</span>
          <span class="data faint ellipsis">{p.path}:{p.line}</span>
        </button>
      {/each}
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
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: var(--space-2);
    border-bottom: 1px solid var(--line);
  }
  .body {
    flex: 1;
    overflow: auto;
    padding: var(--space-1);
  }
  .tw {
    width: 10px;
    color: var(--ink-faint);
    transition: transform 0.1s;
    flex: none;
    text-align: center;
  }
  .tw.open {
    transform: rotate(90deg);
  }
  .file {
    color: var(--ink-dim);
  }
  .current {
    background: var(--surface-2);
    color: var(--ink);
  }
  .stop.current {
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .stop {
    padding-left: 22px;
  }
  .n {
    width: 18px;
    flex: none;
  }
  .pad {
    margin: 0;
    padding: var(--space-2) var(--space-2) var(--space-2) 26px;
  }
  .warn {
    color: var(--warn);
  }
  .moved {
    margin-left: auto;
    flex: none;
  }
  .poi {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    padding: var(--space-2);
  }
  .poi .data {
    max-width: 100%;
  }
</style>
