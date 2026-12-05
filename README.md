# agentom

![agentom: watch Claude Code work as a live 3D atom. Every prompt an atom, follow-ups branch off.](docs/cover.png)

**Your AI agents, in orbit.** agentom shows multi-agent work as a live 3D atom.

- The question is the nucleus.
- Each agent sits on an orbit around it.
- Every message between agents flows as an energy line, and tool calls light up the outer shell.
- Ask a follow-up and a new atom bonds to the first, so a whole conversation becomes a molecule.

![A Claude Code session in agentom: the first prompt's atom, with Explore and code-reviewer subagents, bonded to a follow-up prompt](docs/live.jpg)

**[Try the demo →](https://9bfish8.github.io/agentom/)** It plays a sample Claude Code session in your browser, and you can send prompts, follow-ups and new sessions to see how it works. Nothing to install, and no real Claude runs there: each prompt plays a scene written in advance.

## Watch your Claude Code session

```bash
npx agentom-3d init     # adds agentom's hooks to ~/.claude/settings.json
npx agentom-3d          # opens the viewer on http://127.0.0.1:4317
```

Restart Claude Code after `init`, then use it as usual. Each prompt becomes an atom, subagents join its orbits, and tool calls light up around them. A follow-up prompt bonds a new atom to the last one.

- **No API key, no extra cost.** agentom only reads the events Claude Code's hooks already emit. It never calls a model and never touches your login.
- **Nothing leaves your machine.** The server listens on 127.0.0.1 only.
- **It stays out of the way.** The hooks run in the background (`async`), and if agentom is not running they do nothing.
- `init --project` writes to `./.claude/settings.json` instead. `uninstall` takes the hooks out and leaves the rest of the file alone. A backup is saved next to the file each time.
- Use another port with `AGENTOM_PORT` (set it for Claude Code too).
- The viewer speaks English and Korean. It follows your browser, and the EN / 한 toggle in the top bar switches it.
- Node 18.17 or newer. The package has no dependencies: the viewer ships prebuilt.
- The npm package is `agentom-3d` (npm refused `agentom` as too close to an existing name). Installed globally, the command is plain `agentom`.

### What you see

![A replayed session: tools labeled with the file or command they worked on and colored by kind, the result card in the corner, one failed test run blinking red](docs/replay.jpg)

- **What each tool did, not just its name.** `Edit · Button.tsx`, `Bash · npm test`, `WebFetch · developer.mozilla.org`. Orbs are colored by kind (read, edit, run, search, web, delegate), and a failed call blinks red.
- **A result card for every turn.** Files changed, reads, commands, searches, subagents, failures and time taken. It counts up live while Claude works and flashes when the turn ends.

## Ask from the viewer

Start agentom with `--prompt` and the bar under the atom becomes a prompt box:

```bash
npx agentom-3d --prompt                  # Claude may only read (Read, Grep, Glob, web search...)
npx agentom-3d --prompt --allow-edits    # ...and edit files
npx agentom-3d --prompt --allow-bash     # ...and run shell commands
```

Each prompt runs `claude -p` in the folder you started agentom from, with your own Claude Code login. The turn comes back through the hooks like any other, so run `npx agentom-3d init` first. After the first prompt you can ask a follow-up in the same session (`--resume`) or start a new one, and stop a run from the viewer.

Edits and shell commands are off unless you turn them on, and they are denied outright, even if your own settings allow them. The server only answers on 127.0.0.1 and `localhost`, and running a prompt needs a token that only the viewer page can read, so another website open in your browser cannot send prompts.

## Replay a past session

No hooks needed. agentom reads the transcript Claude Code already keeps in `~/.claude/projects/`:

```bash
npx agentom-3d sessions                  # recent sessions of this project
npx agentom-3d replay                    # replay the newest one
npx agentom-3d replay 3f2a91c0 --speed 20   # a session by id prefix, 20x
```

The replay starts when the viewer opens, at 8x by default, with long pauses cut short. The result card still shows how long the turn really took. The transcript format is internal to Claude Code and undocumented, so replay reads it defensively and skips what it does not know.

## Share a session

```bash
npx agentom-3d export 3f2a91c0 -o session.json
```

This saves a session as a small recording that plays in the browser with no server; the [demo](https://9bfish8.github.io/agentom/) is one (`public/demo-session.json`, a sample session written for the demo). Tool outputs and file contents are left out, but your prompts and Claude's replies stay in, so read the file before you publish it.

## Demo mode

```bash
npm run dev      # http://localhost:5173
```

Without the agentom server, the viewer plays `public/demo-session.json` on a loop, and the prompt box plays scripted scenes (`src/transport/demoAsk.ts`) instead of calling Claude. Add `?mock` to the URL for the older demo: type a prompt and it plays a made-up discussion like a live stream.

## Build from source

```bash
git clone https://github.com/9bfish8/agentom && cd agentom
npm install && npm run build
node cli/bin.mjs init && node cli/bin.mjs
```

## Develop

```bash
npm test         # translator and settings tests
npm run lint
```

## How events work

The viewer reads one stream of events, defined in [`src/entities/event.ts`](src/entities/event.ts):

| Event | Meaning |
| --- | --- |
| `agent.started` | an agent joins (with its role and parent) |
| `agent.thinking` | an agent says or thinks something |
| `tool.called` / `tool.result` | a tool call and its result |
| `message.sent` | one agent talks to another |
| `agent.finished` | an agent is done |

Anything that can emit these six events can be drawn. Claude Code hook inputs are turned into them in [`cli/translate.mjs`](cli/translate.mjs).

## Roadmap

1. Viewer, demo mode
2. Live view of your Claude Code session through hooks
3. Tool labels, result cards, and replay of past sessions
4. npm package and a demo site (this version)
5. Local debate mode on your own Claude Code
6. Adapters for other agent SDKs, and a React component (`<AtomView />`)

## Origin

agentom grew out of **Tikitaka**, a multi-agent debate visualizer built at JunctionX Korea 2026.

## License

[MIT](LICENSE)
