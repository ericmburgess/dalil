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

Options: `--port 4517`, `--tours <dir>`, `--data <dir>` (default `./data`). The
target repo must be a git repo.

## Where tours are kept

Tours, map notes, asserted edges and points of interest are a folder of JSON files:
`map.json`, `points.json` and one `<name>.tour.json` per tour. The folder is chosen
in this order:

1. `--tours <dir>`, if given.
2. `tours/` inside the toured repo, if it already holds a `map.json`. The tours then
   travel with the code they describe; commit them like any other file.
3. Otherwise `<data>/<repo>-<hash>/`, outside the toured repo. Use this for a repo
   that should not gain files.

To start keeping a repo's tours in the repo, run once with
`--tours /path/to/repo/tours`; after that the folder is found by itself.

The tool writes only to that folder and nowhere else in the toured repo. Its own
files there are left out of the file tree and the map.

Each code stop records the text of its first line. When that line no longer reads
the same, the stop is marked "moved" in the Tours tab and listed in `drifted` by
the `tour_get` command.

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
    server/store.ts     tours, map notes and points as a folder of JSON files
    web/src/            Svelte 5 UI, CodeMirror 6, dagre layout
    scripts/check-name.sh   fails if the name is written outside the allowed files
    scripts/test-hooks.sh   tests for the two hooks
    hooks/                  Claude Code hook: a commit must name an issue
    .githooks/pre-push      refuses a push that contains a private word

Call a command by hand: `curl -s -X POST localhost:4517/api/cmd/get_view -d '{}'`.
List them: `curl -s localhost:4517/api/commands`.

## Checks

    npm run check       # type-checks the server, runs the name check and the hook tests

`CLAUDE.md` describes how work is done here (an issue per task, verify locally,
commit to `main`); `GLOSSARY.md` defines the terms. `npm install` points git at
`.githooks/`, whose pre-push hook keeps private words out of this public repo.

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

## Direction

What is planned, in order. The issue is the record of where each one stands.

1. **A tour of this repo, and `npm test` that runs on it** ([#3]). The first tests of
   what the tool does: the tour's stops resolve and a recorded set of navigation
   answers still holds. Runs on every push.
2. **Open a repo at a pinned commit** ([#5]), fetched from its URL.
3. **Bundled tours of open-source projects** ([#6]), each pinned to a commit, used
   as demos and as a slower test tier. They define language support: a language is
   supported when a bundled tour of a real project in that language passes its tests.
   TypeScript first, since it is this tool's own language, then one at a time.

Also open: moving a drifted stop to where its code went ([#4]), and re-reading the
toured repo's git state while the server runs ([#7]).

[#3]: https://github.com/ericmburgess/dalil/issues/3
[#4]: https://github.com/ericmburgess/dalil/issues/4
[#5]: https://github.com/ericmburgess/dalil/issues/5
[#6]: https://github.com/ericmburgess/dalil/issues/6
[#7]: https://github.com/ericmburgess/dalil/issues/7

## Known gaps

- Reads the working tree; it does not pin a snapshot ([#5]). A stop that has moved
  is flagged but not re-anchored: it has to be removed and added again at its new
  lines ([#4]).
- The header's commit and working-tree state, the file list and the map are read
  once at startup; restart the server after the toured repo changes ([#7]).
- Navigation works for Python and TypeScript/JavaScript. Svelte files get
  highlighting only. Python imports of third-party packages do not resolve (no
  virtualenv is chosen); navigation inside the repo works.
- No history view ("what changed since a date").
- One viewer has been tried. Viewer state is per connection on the server, so a
  second viewer should work, but it is untested.
- Startup reads every text file once to find path mentions; untested on a large repo.
- No automated tests of the tool's behaviour yet ([#3]). The browser UI is not
  type-checked.

## Licence

MIT. See `LICENSE`.
