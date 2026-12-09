<script lang="ts">
  import Excerpt from './Excerpt.svelte';
  import { api, renderNote, scope } from './state.svelte';
</script>

<div class="trace">
  {#if scope.trace.items.length === 0}
    <p class="body-sm dim empty">
      No excerpts pinned. Select lines in the code view and choose Pin, or ask the agent for a trace.
    </p>
  {:else}
    <div class="head">
      <h2 class="heading">{scope.trace.title || 'Pinned excerpts'}</h2>
      <span class="data faint">{scope.trace.items.length} excerpts</span>
      <button class="pill" onclick={() => api('trace_remove')}>Clear</button>
    </div>
    {#each scope.trace.items as item, i (item.id)}
      {#if i > 0}<div class="link" aria-hidden="true"></div>{/if}
      <section class="card">
        <header>
          <span class="data step">{i + 1}</span>
          {#if item.label}<span class="control">{item.label}</span>{/if}
          <button class="data loc ellipsis" onclick={() => scope.open(item.path, { start: item.start, end: item.end })}>
            {item.path}:{item.start}–{item.end}
          </button>
          <button class="caption faint unpin" onclick={() => api('trace_remove', { id: item.id })}>Unpin</button>
        </header>
        {#if item.note}<div class="note body">{@html renderNote(item.note)}</div>{/if}
        <Excerpt path={item.path} start={item.start} end={item.end} />
      </section>
    {/each}
  {/if}
</div>

<style>
  .trace {
    height: 100%;
    overflow: auto;
    padding: var(--space-4) var(--space-5) 60px;
  }
  .empty {
    max-width: 60ch;
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: var(--space-3);
    margin-bottom: var(--space-4);
    max-width: 980px;
  }
  .head h2 {
    margin: 0;
    flex: 1;
  }
  .card {
    max-width: 980px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
  }
  .step {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 1px solid var(--line);
    display: grid;
    place-items: center;
    color: var(--ink-dim);
    flex: none;
  }
  .loc {
    color: var(--ink-dim);
    flex: 1;
  }
  .loc:hover {
    color: var(--ink);
    text-decoration: underline;
  }
  .unpin:hover {
    color: var(--alarm);
  }
  .body {
    padding: 0 var(--space-3) var(--space-3) calc(22px + 2 * var(--space-3));
  }
  .link {
    width: 1px;
    height: 20px;
    background: var(--ink-faint);
    margin-left: 23px;
  }
</style>
