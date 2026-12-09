<script lang="ts">
  import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
  import { EditorState, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
  import {
    Decoration, type DecorationSet, EditorView, GutterMarker, drawSelection, gutter, hoverTooltip, keymap, lineNumbers,
  } from '@codemirror/view';
  import { onDestroy, onMount } from 'svelte';
  import { languageFor, readOnly } from './cm';
  import { api, scope } from './state.svelte';

  let host: HTMLDivElement;
  let view: EditorView | null = null;
  let loadedPath = '';

  type Mark = { start: number; end: number; kind: 'focus' | 'hit' } | null;
  const setMark = StateEffect.define<Mark>();
  const markField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      for (const e of tr.effects) {
        if (!e.is(setMark)) continue;
        if (!e.value) return Decoration.none;
        const b = new RangeSetBuilder<Decoration>();
        const cls = Decoration.line({ class: e.value.kind === 'focus' ? 'cs-focus' : 'cs-hit' });
        const last = Math.min(e.value.end, tr.state.doc.lines);
        for (let n = Math.min(e.value.start, last); n <= last; n++) b.add(tr.state.doc.line(n).from, tr.state.doc.line(n).from, cls);
        return b.finish();
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  class PoiMarker extends GutterMarker {
    text: string;
    constructor(text: string) {
      super();
      this.text = text;
    }
    toDOM() {
      const el = document.createElement('span');
      el.className = 'cs-poi-mark';
      el.title = this.text;
      return el;
    }
  }
  const setPois = StateEffect.define<{ line: number; text: string }[]>();
  const poiField = StateField.define<{ line: number; text: string }[]>({
    create: () => [],
    update(v, tr) {
      for (const e of tr.effects) if (e.is(setPois)) return e.value;
      return v;
    },
  });
  const poiGutter = gutter({
    class: 'cs-poi-gutter',
    lineMarker(view, line) {
      const n = view.state.doc.lineAt(line.from).number;
      const p = view.state.field(poiField).find((x) => x.line === n);
      return p ? new PoiMarker(p.text) : null;
    },
    lineMarkerChange: (u) => u.transactions.some((tr) => tr.effects.some((e) => e.is(setPois))),
    initialSpacer: () => new PoiMarker(''),
  });

  function posOf(v: EditorView, offset: number) {
    const line = v.state.doc.lineAt(offset);
    return { line: line.number, col: offset - line.from + 1 };
  }

  const hover = hoverTooltip(
    async (v, offset) => {
      const word = v.state.wordAt(offset);
      if (!word) return null;
      const p = posOf(v, word.from);
      let text: string | null = null;
      try {
        text = (await api('hover', { path: scope.path, line: p.line, col: p.col })).text;
      } catch {
        return null;
      }
      if (!text) return null;
      return {
        pos: word.from,
        end: word.to,
        above: true,
        create() {
          const dom = document.createElement('div');
          dom.className = 'cs-hover';
          dom.textContent = text!.replace(/```\w*\n?/g, '').replace(/\n---\n/g, '\n\n').trim();
          return { dom };
        },
      };
    },
    { hoverTime: 450 },
  );

  function makeState(text: string, path: string) {
    return EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        poiGutter,
        poiField,
        markField,
        drawSelection(),
        highlightSelectionMatches({ minSelectionLength: 2 }),
        search({ top: true }),
        readOnly,
        languageFor(path, text.slice(0, 120)),
        hover,
        keymap.of([
          { key: 'F12', run: (v) => (scope.definition(posOf(v, v.state.selection.main.head)), true) },
          { key: 'Shift-F12', run: (v) => (scope.listing('references', 'Usages', posOf(v, v.state.selection.main.head)), true) },
          ...searchKeymap,
        ]),
        EditorView.domEventHandlers({
          mousedown(ev, v) {
            if (!(ev.metaKey || ev.ctrlKey) || ev.button !== 0) return false;
            const off = v.posAtCoords({ x: ev.clientX, y: ev.clientY });
            if (off === null) return false;
            ev.preventDefault();
            scope.definition(posOf(v, off));
            return true;
          },
        }),
        EditorView.updateListener.of((u) => {
          if (u.selectionSet || u.docChanged) {
            const sel = u.state.selection.main;
            scope.cursor = posOf(u.view, sel.head);
            if (sel.empty) scope.selection = null;
            else {
              const a = u.state.doc.lineAt(sel.from).number;
              const b = u.state.doc.lineAt(sel.to).number;
              scope.selection = { path: scope.path, start: a, end: b, text: u.state.sliceDoc(sel.from, sel.to).slice(0, 2000) };
            }
            scope.report();
          }
          if (u.viewportChanged || u.geometryChanged) reportVisible(u.view);
        }),
      ],
    });
  }

  function reportVisible(v: EditorView) {
    const r = v.scrollDOM.getBoundingClientRect();
    const top = v.lineBlockAtHeight(r.top - v.documentTop);
    const bot = v.lineBlockAtHeight(r.bottom - v.documentTop);
    const vis = { line: v.state.doc.lineAt(top.from).number, endLine: v.state.doc.lineAt(bot.from).number };
    if (vis.line !== scope.visible?.line || vis.endLine !== scope.visible?.endLine) {
      scope.visible = vis;
      scope.report();
    }
  }

  function reveal() {
    if (!view) return;
    const m = scope.mark;
    view.dispatch({ effects: setMark.of(m) });
    if (!m) {
      view.dispatch({ effects: EditorView.scrollIntoView(0, { y: 'start' }) });
      return;
    }
    const doc = view.state.doc;
    const first = doc.line(Math.min(m.start, doc.lines));
    const last = doc.line(Math.min(m.end, doc.lines));
    const tall = m.end - m.start > 25;
    view.dispatch({
      selection: { anchor: first.from },
      effects: EditorView.scrollIntoView(tall ? first.from : Math.floor((first.from + last.to) / 2), {
        y: tall ? 'start' : 'center',
        yMargin: 48,
      }),
    });
  }

  onMount(() => {
    view = new EditorView({ parent: host, state: makeState('', '') });
    scroller = view.scrollDOM;
    scroller.addEventListener('scroll', onScroll, { passive: true });
  });
  let scroller: HTMLElement | null = null;
  const onScroll = () => view && reportVisible(view);
  onDestroy(() => {
    scroller?.removeEventListener('scroll', onScroll);
    view?.destroy();
  });

  $effect(() => {
    // re-run on file change or on any request to reveal a range
    scope.revealSeq;
    const path = scope.path;
    const text = scope.text;
    if (!view) return;
    if (path !== loadedPath) {
      loadedPath = path;
      view.setState(makeState(text, path));
    }
    requestAnimationFrame(reveal);
  });

  $effect(() => {
    const path = scope.path;
    const mine = scope.pois.filter((p) => p.path === path).map((p) => ({ line: p.line, text: `${p.kind}: ${p.note}` }));
    scope.revealSeq;
    queueMicrotask(() => view?.dispatch({ effects: setPois.of(mine) }));
  });
</script>

<div class="host" bind:this={host}></div>

<style>
  .host {
    height: 100%;
    min-height: 0;
  }
</style>
