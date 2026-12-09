# Working in this repo

A read-only IDE for touring a codebase with an AI agent. `README.md` says what it
does and how to run it; `GLOSSARY.md` defines the terms the UI, the commands and
the code share. This file is how work gets done here.

## One workflow

1. **Open an issue first** (see below).
2. **Verify locally.** Exercise the change: start the server on a real repo, drive
   the UI in a browser, call the commands. Then `npm run check`.
3. **Commit to `main`** with a message that says why, naming the issue, and push.

No branches, no pull requests. CI (`.github/workflows/ci.yml`) runs on every push
to `main` as a safety net behind you, not a gate in front of you: look at it after
a push and fix forward or revert if it is red.

**If a change is not verifiable locally, that is the signal to slow down**: write
the test or check that would verify it, then make the change.

## Every task gets a GitHub issue, unless the maintainer explicitly says otherwise

Size does not matter. The tracker is the record of how the tool has grown and of
what is in progress.

1. **Open it before the first commit** (`gh issue create`, label `enhancement` or
   `bug`): the goal, what exists, the plan as numbered steps, what is out of scope.
2. **Comment as each step ships**: the commit, what was verified, what is left, and
   anything only a person can do, spelled out as an explicit ask.
3. **Close it** when the last step is pushed, with a one-line summary. Anything that
   spilled over is put to the maintainer, who decides whether it gets an issue.
   Never open one he did not ask for.

GitHub is the source of truth for status: an open issue is not shipped, whatever
has been committed. Read the issue's state before saying something is done.

`hooks/commit-needs-issue.sh` (a Claude Code hook, wired in `.claude/settings.json`)
refuses a `git commit` by Claude whose message has neither `#<issue>` nor a
`No-Issue: <what the maintainer said>` trailer.

## This repo is public

- Nothing from a private repo goes in: no hostnames, no file paths, no names of
  people, employers or other projects. Tours of private code are kept in that code's
  own repo (`README.md`, "Where tours are kept"), never here.
- `.githooks/pre-push` refuses a push whose new commits contain a word from a private
  word list kept outside the repo (default `~/.config/git/private-words`; one word
  or phrase per line). `npm install` wires the hook up. With no list it only says so.
- Issues and commit messages are public too.

## The name is provisional

The tool's name is written in `name.ts` and four other files, listed in the
README's "Renaming" section. `scripts/check-name.sh` fails if it appears anywhere
else. In code, name things by what they do, never after the tool.

## What `npm run check` covers, and what it does not

- Covers: type-checking the server (`tsc`), the name check, the hook tests.
- Does not cover: the browser UI (not type-checked; `svelte-check` does not accept
  TypeScript 7, which this repo needs for its language server), and the behaviour of
  the tool itself (no automated tests yet). Until those exist, a UI change is
  verified by building it and looking at it.

## Conventions that bite

- **The server does not reload.** After editing anything under `server/`, restart
  it. After editing anything under `web/`, run `npm run build`; the server serves
  `web/dist`.
- **TypeScript 7 is the language server.** `tsc --lsp --stdio` is built in; there is
  no `tsserver.js` and `typescript-language-server` is not used.
- **One command table.** A new operation is one entry in `server/commands.ts`; that
  makes it an HTTP command and an MCP tool at once. Do not add an endpoint that only
  the browser can reach: what a person can do here, an agent can too.
- **The tool writes only to the tours folder.** Never write anywhere else in the
  repo being toured.
- **UI copy.** A label earns its place only by saying how to read what is next to
  it: a unit, a count, a source, a method. No taglines or scene-setting subtitles.
