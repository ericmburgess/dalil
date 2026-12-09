// CodeMirror setup shared by the main viewer and the trace excerpts.
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { yaml } from '@codemirror/lang-yaml';
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { xml } from '@codemirror/legacy-modes/mode/xml';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { svelte } from '@replit/codemirror-lang-svelte';

export function languageFor(path: string, firstLine = ''): Extension {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
  switch (ext) {
    case 'py': case 'pyi': return python();
    case 'ts': case 'mts': case 'cts': return javascript({ typescript: true });
    case 'tsx': return javascript({ typescript: true, jsx: true });
    case 'js': case 'mjs': case 'cjs': return javascript();
    case 'jsx': return javascript({ jsx: true });
    case 'svelte': return svelte();
    case 'md': return markdown();
    case 'json': return json();
    case 'yml': case 'yaml': return yaml();
    case 'html': return html();
    case 'css': return css();
    case 'sh': case 'bash': case 'zsh': return StreamLanguage.define(shell);
    case 'toml': return StreamLanguage.define(toml);
    case 'xml': case 'plist': return StreamLanguage.define(xml);
    case 'conf': case 'ini': case 'env': case 'service': case 'timer': case 'list':
      return StreamLanguage.define(properties);
  }
  if (base === 'Dockerfile') return StreamLanguage.define(dockerFile);
  if (/^#!.*\b(ba|z)?sh\b/.test(firstLine)) return StreamLanguage.define(shell);
  if (/^#!.*python/.test(firstLine)) return python();
  return [];
}

const style = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.modifier, t.definitionKeyword, t.moduleKeyword], color: 'var(--syn-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--syn-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.definition(t.variableName), t.function(t.definition(t.variableName)), t.definition(t.propertyName)], color: 'var(--syn-def)', fontWeight: '600' },
  { tag: [t.className, t.typeName, t.namespace, t.tagName], color: 'var(--syn-type)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--syn-prop)' },
  { tag: [t.meta, t.annotation, t.processingInstruction, t.punctuation, t.bracket, t.operator], color: 'var(--syn-meta)' },
  { tag: t.heading, color: 'var(--syn-def)', fontWeight: '700' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: 'var(--syn-string)' },
  { tag: t.monospace, color: 'var(--syn-prop)' },
]);

/** Read-only, but with a cursor and selection so keyboard navigation works. */
export const readOnly: Extension = [
  EditorState.readOnly.of(true),
  syntaxHighlighting(style),
  EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-readonly': 'true' }),
];
