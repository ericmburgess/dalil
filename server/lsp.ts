// A minimal Language Server Protocol client over stdio. One instance per language server.
import { spawn, type ChildProcess } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import {
  createMessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
  type MessageConnection,
} from 'vscode-jsonrpc/node';
import type { Repo } from './repo.ts';

export type LspSpec = {
  name: string;
  cmd: string;
  args: string[];
  languageId: (path: string) => string;
  /** Answer to a workspace/configuration item, by section. */
  settings?: (section: string | undefined) => unknown;
  initializationOptions?: unknown;
};

export class LspClient {
  private proc: ChildProcess | null = null;
  private conn: MessageConnection | null = null;
  private starting: Promise<void> | null = null;
  private opened = new Set<string>();
  failed: string | null = null;

  constructor(
    private spec: LspSpec,
    private repo: Repo,
  ) {}

  get name() {
    return this.spec.name;
  }

  uri(p: string): string {
    return pathToFileURL(this.repo.abs(p)).toString();
  }

  /** Repo-relative path of a file URI, or null when it is outside the repo. */
  pathOf(uri: string): string | null {
    if (!uri.startsWith('file:')) return null;
    try {
      return this.repo.rel(fileURLToPath(uri));
    } catch {
      return null;
    }
  }

  start(): Promise<void> {
    if (!this.starting) {
      this.starting = this.doStart().catch((e) => {
        this.failed = String(e?.message ?? e);
        throw e;
      });
    }
    return this.starting;
  }

  private async doStart() {
    const proc = spawn(this.spec.cmd, this.spec.args, {
      cwd: this.repo.root,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = proc;
    proc.stderr!.on('data', () => {});
    proc.on('exit', (code) => {
      this.failed = `${this.spec.name} exited (${code})`;
      this.conn = null;
    });
    const conn = createMessageConnection(
      new StreamMessageReader(proc.stdout!),
      new StreamMessageWriter(proc.stdin!),
    );
    conn.onRequest('workspace/configuration', (params: { items: { section?: string }[] }) =>
      params.items.map((it) => this.spec.settings?.(it.section) ?? null),
    );
    conn.onRequest('client/registerCapability', () => null);
    conn.onRequest('client/unregisterCapability', () => null);
    conn.onRequest('window/workDoneProgress/create', () => null);
    conn.onRequest('workspace/workspaceFolders', () => [
      { uri: pathToFileURL(this.repo.root).toString(), name: this.repo.name },
    ]);
    conn.onNotification(() => {});
    conn.onError(() => {});
    conn.listen();

    const rootUri = pathToFileURL(this.repo.root).toString();
    await conn.sendRequest('initialize', {
      processId: process.pid,
      rootUri,
      rootPath: this.repo.root,
      workspaceFolders: [{ uri: rootUri, name: this.repo.name }],
      initializationOptions: this.spec.initializationOptions,
      capabilities: {
        workspace: { configuration: true, workspaceFolders: true, symbol: {} },
        textDocument: {
          synchronization: { didSave: false },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          definition: { linkSupport: true },
          implementation: { linkSupport: true },
          typeDefinition: { linkSupport: true },
          references: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          callHierarchy: {},
          typeHierarchy: {},
        },
        general: { positionEncodings: ['utf-16'] },
      },
    });
    await conn.sendNotification('initialized', {});
    this.conn = conn;
  }

  async ensureOpen(p: string) {
    await this.start();
    if (this.opened.has(p)) return;
    const text = this.repo.read(p);
    if (text === null) throw new Error(`cannot read ${p}`);
    this.opened.add(p);
    await this.conn!.sendNotification('textDocument/didOpen', {
      textDocument: { uri: this.uri(p), languageId: this.spec.languageId(p), version: 1, text },
    });
  }

  async request<T = any>(method: string, params: unknown, timeoutMs = 20000): Promise<T> {
    await this.start();
    if (!this.conn) throw new Error(this.failed ?? `${this.spec.name} is not running`);
    return await Promise.race([
      this.conn.sendRequest(method, params) as Promise<T>,
      new Promise<T>((_, rej) =>
        setTimeout(() => rej(new Error(`${this.spec.name}: ${method} timed out`)), timeoutMs),
      ),
    ]);
  }

  stop() {
    try {
      this.proc?.kill();
    } catch {}
  }
}
