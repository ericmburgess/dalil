// The shared tour session: what the agent is pointing at, what each viewer is looking
// at, the current trace and tour position. Lives on the server so every viewer and the
// agent see the same thing.
export type Span = { path: string; start: number; end: number };

export type Focus =
  | { kind: 'code'; path: string; start: number; end: number; title?: string; note?: string }
  | { kind: 'map'; component?: string; edge?: string; title?: string; note?: string }
  | { kind: 'trace'; title?: string; note?: string };

export type TraceItem = Span & { id: string; label?: string; note?: string };

export type Viewer = {
  centre: 'map' | 'code' | 'trace';
  follow: boolean;
  path?: string;
  line?: number; // first visible line
  endLine?: number; // last visible line
  cursor?: { line: number; col: number };
  symbol?: string; // enclosing symbol of the cursor
  selection?: Span & { text: string };
  component?: string; // selected on the map
  at: number;
};

export type LogEntry = { who: 'agent' | 'human'; what: string; detail?: string; at: number };

export class Session {
  focus: Focus | null = null;
  focusSeq = 0;
  trace: { title: string; items: TraceItem[] } = { title: '', items: [] };
  tour: { id: string; index: number } | null = null;
  viewers = new Map<string, Viewer>();
  log: LogEntry[] = [];
  broadcast: (msg: object) => void = () => {};

  snapshot() {
    return {
      focus: this.focus,
      focusSeq: this.focusSeq,
      trace: this.trace,
      tour: this.tour,
    };
  }

  push() {
    this.broadcast({ type: 'session', session: this.snapshot() });
  }

  note(who: LogEntry['who'], what: string, detail?: string) {
    const last = this.log[this.log.length - 1];
    if (last && last.who === who && last.what === what && last.detail === detail) {
      last.at = Date.now();
      return;
    }
    this.log.push({ who, what, detail, at: Date.now() });
    if (this.log.length > 80) this.log.splice(0, this.log.length - 80);
  }

  setFocus(f: Focus, who: LogEntry['who']) {
    this.focus = f;
    this.focusSeq++;
    const where =
      f.kind === 'code' ? `${f.path}:${f.start}-${f.end}` : f.kind === 'map' ? (f.component ?? f.edge ?? 'map') : 'trace';
    this.note(who, 'show', where);
    this.push();
  }
}
