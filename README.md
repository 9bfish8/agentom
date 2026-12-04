# agentom

**Your AI agents, in orbit.** agentom shows multi-agent work as a live 3D atom.

- The question is the nucleus.
- Each agent sits on an orbit around it.
- Every message between agents flows as an energy line, and tool calls light up the outer shell.
- Ask a follow-up and a new atom bonds to the first, so a whole conversation becomes a molecule.

![A Claude Code session in agentom: the first prompt's atom, with Explore and code-reviewer subagents, bonded to a follow-up prompt](docs/live.jpg)

> Status: early. Not on npm yet, so run it from a clone for now.

## Watch your Claude Code session

```bash
git clone https://github.com/9bfish8/agentom && cd agentom
npm install && npm run build

node cli/bin.mjs init     # adds agentom's hooks to ~/.claude/settings.json
node cli/bin.mjs          # opens the viewer on http://127.0.0.1:4317
```

Restart Claude Code after `init`, then use it as usual. Each prompt becomes an atom, subagents join its orbits, and tool calls light up around them. A follow-up prompt bonds a new atom to the last one.

- **No API key, no extra cost.** agentom only reads the events Claude Code's hooks already emit. It never calls a model and never touches your login.
- **Nothing leaves your machine.** The server listens on 127.0.0.1 only.
- **It stays out of the way.** The hooks run in the background (`async`), and if agentom is not running they do nothing.
- `init --project` writes to `./.claude/settings.json` instead. `uninstall` takes the hooks out and leaves the rest of the file alone. A backup is saved next to the file each time.
- Use another port with `AGENTOM_PORT` (set it for Claude Code too).

Once agentom is on npm, the commands become `npx agentom init` and `npx agentom`.

## Demo mode

```bash
npm run dev      # http://localhost:5173
```

Without the agentom server, the viewer runs on generated data: type a prompt and it plays a made-up discussion like a live stream.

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
2. Live view of your Claude Code session through hooks (this version)
3. Publish to npm, save sessions to replay them later
4. Local debate mode on your own Claude Code
5. Adapters for other agent SDKs, and a React component (`<AtomView />`)

## Origin

agentom grew out of **Tikitaka**, a multi-agent debate visualizer built at JunctionX Korea 2026.

## License

[MIT](LICENSE)
