<script lang="ts">
  import { api, scope, type Sym } from './state.svelte';

  let q = $state('');
  let open = $state(false);
  let syms = $state<Sym[]>([]);
  let idx = $state(0);
  let input: HTMLInputElement;
  let timer: ReturnType<typeof setTimeout>;

  const files = $derived.by(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    const parts = s.split(/\s+/);
    return scope.files
      .filter((f) => parts.every((p) => f.toLowerCase().includes(p)))
      .sort((a, b) => score(a, s) - score(b, s) || a.length - b.length)
      .slice(0, 8);
  });
  function score(f: string, s: string) {
    const base = f.slice(f.lastIndexOf('/') + 1).toLowerCase();
    return base === s ? 0 : base.startsWith(s) ? 1 : base.includes(s) ? 2 : 3;
  }
  type Item = { kind: 'file'; path: string } | { kind: 'sym'; sym: Sym } | { kind: 'text' };
  const items = $derived<Item[]>([
    ...syms.slice(0, 12).map((sym) => ({ kind: 'sym' as const, sym })),
    ...files.map((path) => ({ kind: 'file' as const, path })),
    ...(q.trim().length >= 2 ? [{ kind: 'text' as const }] : []),
  ]);

  function changed() {
    open = true;
    idx = 0;
    clearTimeout(timer);
    const query = q.trim();
    if (query.length < 2) return (syms = []);
    timer = setTimeout(async () => {
      const r = await api('find_symbol', { query, limit: 20 });
      if (query === q.trim()) syms = r;
    }, 140);
  }
  function choose(it: Item) {
    open = false;
    if (it.kind === 'file') scope.open(it.path);
    else if (it.kind === 'sym') scope.open(it.sym.path, { start: it.sym.line, end: it.sym.line });
    else scope.textSearch(q.trim());
    input.blur();
  }
  function key(ev: KeyboardEvent) {
    if (ev.key === 'ArrowDown') (idx = Math.min(idx + 1, items.length - 1)), ev.preventDefault();
    else if (ev.key === 'ArrowUp') (idx = Math.max(idx - 1, 0)), ev.preventDefault();
    else if (ev.key === 'Enter' && items[idx]) choose(items[idx]);
    else if (ev.key === 'Escape') (open = false), input.blur();
  }
  export function focus() {
    input.focus();
    input.select();
  }
</script>

<div class="search">
  <input
    bind:this={input}
    bind:value={q}
    oninput={changed}
    onkeydown={key}
    onfocus={() => (open = true)}
    onblur={() => setTimeout(() => (open = false), 150)}
    placeholder="Symbol, file or text"
    aria-label="Search symbols, files and text"
    spellcheck="false"
  />
  <span class="data faint hint">⌘P</span>
  {#if open && items.length}
    <div class="menu">
      {#each items as it, i}
        <button class="row" class:active={i === idx} onmousedown={(e) => (e.preventDefault(), choose(it))} onmouseenter={() => (idx = i)}>
          {#if it.kind === 'sym'}
            <span class="label k">{it.sym.kind}</span>
            <span class="mono name ellipsis">{it.sym.name}</span>
            <span class="data faint ellipsis loc">{it.sym.path}:{it.sym.line}</span>
          {:else if it.kind === 'file'}
            <span class="label k">file</span>
            <span class="mono name ellipsis">{it.path.slice(it.path.lastIndexOf('/') + 1)}</span>
            <span class="data faint ellipsis loc">{it.path}</span>
          {:else}
            <span class="label k">text</span>
            <span class="body-sm">Search file contents for "{q.trim()}"</span>
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .search {
    position: relative;
    flex: 1;
    max-width: 560px;
  }
  input {
    width: 100%;
    height: 30px;
    padding: 0 44px 0 12px;
    background: var(--bg-2);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    color: var(--ink);
    font: 400 13px var(--font-body);
  }
  input::placeholder {
    color: var(--ink-faint);
  }
  .hint {
    position: absolute;
    right: 10px;
    top: 9px;
    pointer-events: none;
  }
  .menu {
    position: absolute;
    top: 34px;
    left: 0;
    right: 0;
    z-index: 20;
    padding: var(--space-1);
    background: var(--bg-2);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-menu);
    max-height: 70vh;
    overflow: auto;
  }
  .row.active {
    background: var(--surface-2);
  }
  .k {
    width: 74px;
    flex: none;
  }
  .name {
    font-size: 13px;
    flex: none;
    max-width: 50%;
  }
  .loc {
    margin-left: auto;
  }
</style>
