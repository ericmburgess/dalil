<script lang="ts">
  import { EditorState } from '@codemirror/state';
  import { EditorView, lineNumbers } from '@codemirror/view';
  import { onDestroy } from 'svelte';
  import { languageFor, readOnly } from './cm';
  import { api } from './state.svelte';

  let { path, start, end }: { path: string; start: number; end: number } = $props();
  let host: HTMLDivElement;
  let view: EditorView | null = null;

  $effect(() => {
    const p = path, s = start, e = end;
    api('read_file', { path: p, start: s, end: e }).then((r) => {
      view?.destroy();
      view = new EditorView({
        parent: host,
        state: EditorState.create({
          doc: r.text,
          extensions: [
            lineNumbers({ formatNumber: (n) => String(n + r.start - 1) }),
            readOnly,
            EditorView.editable.of(false),
            languageFor(p),
          ],
        }),
      });
    });
  });
  onDestroy(() => view?.destroy());
</script>

<div class="excerpt" bind:this={host}></div>

<style>
  .excerpt {
    border-top: 1px solid var(--line);
    max-height: 420px;
    overflow: auto;
  }
  .excerpt :global(.cm-editor) {
    height: auto;
    background: var(--bg);
  }
</style>
