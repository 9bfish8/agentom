# agentom

**Your AI agents, in orbit.** agentom shows multi-agent work as a live 3D atom.

- The question is the nucleus.
- Each agent sits on an orbit around it.
- Every message between agents flows as an energy line, and tool calls light up the outer shell.
- Ask a follow-up and a new atom bonds to the first, so a whole conversation becomes a molecule.

> Status: early. This first version is the viewer only, running on generated demo data.
> Connecting your own Claude Code session (`npx agentom`) is the next step.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm run build
npm run lint
```

No backend is needed. Type a prompt and the app generates a discussion scenario and replays it like a live stream.

## How events work

The viewer reads one stream of events, defined in [`src/entities/event.ts`](src/entities/event.ts):

| Event | Meaning |
| --- | --- |
| `agent.started` | an agent joins (with its role and parent) |
| `agent.thinking` | an agent says or thinks something |
| `tool.called` / `tool.result` | a tool call and its result |
| `message.sent` | one agent talks to another |
| `agent.finished` | an agent is done |

Anything that can emit these six events can be drawn. The source of events sits behind the `RunDriver` interface in [`src/transport/types.ts`](src/transport/types.ts).

## Roadmap

1. Viewer, demo mode (this version)
2. `npx agentom`: a local collector that turns Claude Code hooks into events. Nothing leaves your machine, and no API key is needed.
3. Local debate mode on your own Claude Code
4. Adapters for other agent SDKs, and a React component (`<AtomView />`)

## Origin

agentom grew out of **Tikitaka**, a multi-agent debate visualizer built at JunctionX Korea 2026.

## License

[MIT](LICENSE)
