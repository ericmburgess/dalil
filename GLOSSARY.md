# Glossary

The words the UI, the commands and the code use, with one meaning each.

| Term | Meaning |
|---|---|
| **Toured repo** | The repository being looked at. Read-only to the tool, apart from the tours folder |
| **Tours folder** | Where tours, map notes and points are kept as JSON: inside the toured repo (`tours/`) or outside it. `server/store.ts` |
| **Component** | A directory shown as one box on the map. By default each top-level directory; a **split** directory shows its subdirectories instead (those with at least six files) |
| **Hub** | A component connected to most others (a shared library, root scripts). Drawn apart; its edges appear only when it or a neighbour is selected |
| **Edge** | A connection from one component to another, always with a source and evidence lines |
| **Edge source** | Where an edge came from: `import` (a Python import resolved to a file in the repo), `path` (a script or config names another file), `doc` (a Markdown file names another file), `asserted` (an agent added it) |
| **Asserted edge** | An edge no static analysis shows (an HTTP call, a queue, a naming convention), added by an agent with the lines that support it. Drawn dashed |
| **Evidence** | The specific lines behind an edge. Every edge can be opened down to them |
| **File reference** | One file naming or importing another. The file-level fact that edges are built from; also what "Referenced by" lists |
| **Focus** | The one thing the agent (or a tour) is currently pointing at: a code range, a map component or the trace. Shared by every viewer |
| **Follow** | A viewer setting: when on, the view moves to each new focus |
| **Viewer** | One browser connected to the session. The server knows each viewer's file, visible lines, cursor, selection and map selection |
| **Session** | The shared state on the server: focus, trace, tour position, viewers, recent navigation. Not saved |
| **Tour** | A saved, ordered list of stops with a title and summary. One file |
| **Stop** | One step of a tour: a code range or a map component, with a title and a note |
| **Anchor** | The text of a code stop's first line when the stop was written |
| **Moved** (drifted) | A stop whose first line no longer matches its anchor |
| **Trace** | An ordered stack of code excerpts shown together: a request, a value or a call chain followed through the code. Part of the session, not saved |
| **Excerpt** | A line range of one file, shown on its own |
| **Point** (of interest) | A single line marked with a kind (invariant, hazard, surprise, entry) and a note. Saved |
| **Command** | One operation of the tool, defined once in `server/commands.ts` and reachable over HTTP and as an MCP tool |
| **Actor** | Who ran a command: `human` (the browser) or `agent` |
