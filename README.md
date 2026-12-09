# dalil

A read-only IDE for touring a codebase with an AI agent. The person and the agent
drive the same view through the same commands: everything the browser can do is
also an MCP tool, and the agent can read what the person is looking at.

*Dalīl* is Arabic for both "guide" and "evidence". The name is provisional (see
[Renaming](#renaming)).

Status: early prototype. Tried on a Python, shell and Markdown monorepo and on its
own TypeScript source.

## Run

Needs Node 22 or later, git and ripgrep (`rg`).

    npm install
    npm run build                         # builds the browser UI into web/dist
    npm start -- --repo /path/to/repo     # UI on http://localhost:4517/, MCP on /mcp

Options: `--port 4517`, `--data <dir>` (default `./data`). The target repo must be
a git repo; it is never written to. Notes, tours and map annotations are kept in
`data/<repo>-<hash>/state.json`.

The server listens on localhost only and has no authentication.

To give a Claude Code session the tools, start it in this directory (`.mcp.json`
is picked up) or run `claude mcp add --transport http dalil http://localhost:4517/mcp`.

## What is in it

- **Map**: one component per top-level directory, edges between them, each edge
  labelled with where it came from: a Python import, a path named in a script or
  config, a mention in Markdown, or an assertion by the agent with evidence lines.
- **Code**: read-only viewer with go to definition (F12 or ⌘-click), usages
  (⇧F12), callers, implementations, hover, outline, symbol/file/text search (⌘P),
  back/forward (⌥←/→). "Referenced by" works for any file type, by path mentions.
- **Trace**: a stack of excerpts in order, set by the agent or pinned by hand.
- **Tours**: saved, ordered stops (code ranges or map components) with notes.
- **Points**: marked lines with a kind (invariant, hazard, surprise, entry).
- **Follow the agent**: when on, the view moves wherever the agent points.

## Layout

    name.ts             the tool's name, in one place
    server/main.ts      HTTP, WebSocket, MCP endpoint
    server/commands.ts  every operation, once: HTTP API and MCP tools both read this table
    server/intel.ts     language servers (pyright, tsc --lsp) plus shell/Markdown fallbacks
    server/edges.ts     component map and file-to-file references
    server/session.ts   shared focus, trace, tour position, what each viewer sees
    server/store.ts     persisted annotations, tours, points
    web/src/            Svelte 5 UI, CodeMirror 6, dagre layout
    scripts/check-name.sh   fails if the name is written outside the allowed files

Call a command by hand: `curl -s -X POST localhost:4517/api/cmd/get_view -d '{}'`.
List them: `curl -s localhost:4517/api/commands`.

## Checks

    npm run check       # type-checks the server, then runs scripts/check-name.sh

## Renaming

The name is expected to change. To rename:

1. Change `APP_NAME` in `name.ts`. The page title, MCP server name, log prefix and
   browser storage key follow from it.
2. Change `name` in `package.json`, then run `npm install` to update the lock file.
3. Change the server key in `.mcp.json`.
4. Update this README.
5. Rename the folder and the GitHub repo.

`scripts/check-name.sh` fails if the name appears in any other tracked file, so the
list above stays complete. Outside this repo, a rename also means updating any
other project's MCP configuration that points here by name. Saved column widths in
the browser reset, because the storage key changes.

## Known gaps

- Reads the working tree and records HEAD; it does not pin a snapshot. A tour
  written at another commit shows a warning, nothing more.
- Svelte files get highlighting only. Python imports of third-party packages do
  not resolve (no virtualenv is chosen); navigation inside the repo works.
- No history view ("what changed since a date").
- One viewer has been tried. Viewer state is per connection on the server, so a
  second viewer should work, but it is untested.
- Startup reads every text file once to find path mentions; untested on a large repo.
- No automated tests beyond the type check and the name check.
