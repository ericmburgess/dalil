// The server: one process serving the browser UI, the command API, the
// WebSocket session channel and the MCP endpoint for agents.
//   tsx server/main.ts --repo <path> [--port 4517] [--tours <dir>] [--data ./data]
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { WebSocketServer, type WebSocket } from 'ws';
import { APP_NAME } from '../name.ts';
import { commands, runCommand, type Ctx } from './commands.ts';
import { Graph } from './edges.ts';
import { Intel } from './intel.ts';
import { Repo } from './repo.ts';
import { Session, type Viewer } from './session.ts';
import { locateStore, newId, Store } from './store.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const expand = (p: string) => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);

const repoArg = arg('repo');
if (!repoArg) {
  console.error('usage: tsx server/main.ts --repo <path> [--port 4517] [--tours <dir>] [--data <dir>]');
  process.exit(2);
}
const port = Number(arg('port', '4517'));
const repo = new Repo(expand(repoArg));
const toursArg = arg('tours');
const where = locateStore(repo.root, toursArg && expand(toursArg), expand(arg('data', path.join(HERE, '..', 'data'))!));
const store = new Store(where.dir);
repo.hide = (abs) => store.owns(abs);
repo.refresh();
const intel = new Intel(repo);
const graph = new Graph(repo, store);
const session = new Session();
const base = { repo, intel, graph, store, session };

// ---- HTTP ------------------------------------------------------------------

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', json: 'application/json',
  svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png', ico: 'image/x-icon',
};
const DIST = path.join(HERE, '..', 'web', 'dist');

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const s = Buffer.concat(chunks).toString('utf8');
      if (!s) return resolve(undefined);
      try {
        resolve(JSON.parse(s));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function json(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function mcpServer() {
  const server = new McpServer({ name: APP_NAME, version: '0.0.1' });
  for (const cmd of commands) {
    server.registerTool(cmd.name, { description: cmd.description, inputSchema: cmd.shape }, async (args: any) => {
      try {
        const result = await cmd.run(args, { ...base, actor: 'agent' });
        return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 1) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: String(e?.message ?? e) }], isError: true };
      }
    });
  }
  return server;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') return json(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
      const body = await readBody(req);
      const mcp = mcpServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        transport.close();
        mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
      return;
    }
    if (url.pathname === '/api/commands') {
      return json(res, 200, commands.map((c) => ({ name: c.name, description: c.description })));
    }
    if (url.pathname.startsWith('/api/cmd/') && req.method === 'POST') {
      const name = url.pathname.slice('/api/cmd/'.length);
      const actor: Ctx['actor'] = req.headers['x-actor'] === 'human' ? 'human' : 'agent';
      try {
        const result = await runCommand(name, await readBody(req), { ...base, actor });
        return json(res, 200, { ok: true, result });
      } catch (e: any) {
        return json(res, 400, { ok: false, error: String(e?.message ?? e) });
      }
    }
    // static files, falling back to the app shell
    let file = path.join(DIST, path.normalize(url.pathname));
    if (!file.startsWith(DIST)) return json(res, 403, { error: 'forbidden' });
    if (!existsSync(file) || statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    if (!existsSync(file)) {
      res.writeHead(503, { 'content-type': 'text/plain' });
      return res.end('UI not built. Run: npm run build');
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file).slice(1)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  } catch (e: any) {
    if (!res.headersSent) json(res, 500, { error: String(e?.message ?? e) });
  }
});

// ---- WebSocket: session state out, viewer state in ---------------------------

const wss = new WebSocketServer({ server, path: '/ws' });
const sockets = new Map<WebSocket, string>();

session.broadcast = (msg) => {
  const s = JSON.stringify(msg);
  for (const ws of sockets.keys()) if (ws.readyState === ws.OPEN) ws.send(s);
};
store.onChange = () => session.broadcast({ type: 'store' });

wss.on('connection', (ws) => {
  const id = newId();
  sockets.set(ws, id);
  ws.send(JSON.stringify({ type: 'hello', id, session: session.snapshot() }));
  ws.on('message', async (data) => {
    let msg: any;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (msg.type !== 'view') return;
    const prev = session.viewers.get(id);
    const v: Viewer = { ...msg.view, at: Date.now() };
    if (v.path && v.cursor) v.symbol = await intel.enclosing(v.path, v.cursor.line).catch(() => undefined);
    session.viewers.set(id, v);
    if (v.centre === 'code' && v.path && v.path !== prev?.path) session.note('human', 'open', v.path);
    if (v.centre === 'map' && v.component && v.component !== prev?.component) session.note('human', 'select component', v.component);
    if (v.selection && v.selection.text !== prev?.selection?.text)
      session.note('human', 'select', `${v.selection.path}:${v.selection.start}-${v.selection.end}`);
  });
  ws.on('close', () => {
    sockets.delete(ws);
    session.viewers.delete(id);
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`${APP_NAME}: ${repo.name} @ ${repo.head}${repo.dirty ? ' (uncommitted changes)' : ''}`);
  console.log(`  UI   http://localhost:${port}/`);
  console.log(`  MCP  http://localhost:${port}/mcp`);
  console.log(`  tours ${store.dir} (${where.how})`);
  intel.warm();
  graph.build();
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    intel.stop();
    process.exit(0);
  });
}
