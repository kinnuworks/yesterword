// A small MCP server (Streamable HTTP, stateless JSON responses) so an agent can take part in a team's Yesterword:
// read today's clues, or post what it shipped as a line for the next puzzle.
import type { Config } from "@netlify/functions";
import { addLine, HttpError, teamState } from "./api.mts";

const TOOLS = [
  {
    name: "post_update",
    description:
      "Post one specific line about work done (by you or for a teammate) to a Yesterword team. The next puzzle, set by an AI model through Netlify AI Gateway, may turn a word from it into a crossword clue.",
    inputSchema: {
      type: "object",
      properties: {
        team: { type: "string", description: "The team's slug: the last part of its link, yesterword.netlify.app/t/<slug>" },
        author: { type: "string", description: "Who did the work, as it should appear in the clue (up to 24 characters)" },
        update: { type: "string", description: "One specific line, 12 to 200 characters, e.g. 'Moved the nightly backup job to the new cluster'" },
      },
      required: ["team", "author", "update"],
    },
  },
  {
    name: "get_puzzle",
    description: "Get a team's current crossword: who set it and each clue with its number, direction and length (no answers).",
    inputSchema: {
      type: "object",
      properties: { team: { type: "string", description: "The team's slug" } },
      required: ["team"],
    },
  },
];

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };

async function call(name: string, args: Record<string, unknown>) {
  const team = String(args.team ?? "");
  if (name === "post_update") {
    await addLine(team, args.author, args.update);
    const s = await teamState(team);
    const n = s.fresh.length;
    return `Posted to ${s.team.name}. ${n} ${n === 1 ? "line is" : "lines are"} waiting for the next puzzle, which ${s.nextSetter.label} (${s.nextSetter.provider}) will set. Team page: https://yesterword.netlify.app/t/${s.team.slug}`;
  }
  if (name === "get_puzzle") {
    const s = await teamState(team);
    if (!s.puzzle) return `${s.team.name} has no puzzle yet; it needs at least three lines.`;
    const clues = s.puzzle.words
      .slice()
      .sort((a, b) => (a.dir === b.dir ? a.number - b.number : a.dir === "across" ? -1 : 1))
      .map((w) => `${w.number} ${w.dir}: ${w.clue}`);
    return `${s.team.name}, set by ${s.puzzle.setterLabel} (${s.puzzle.provider}) via Netlify AI Gateway.\n${clues.join("\n")}\nPlay it at https://yesterword.netlify.app/t/${s.team.slug}`;
  }
  throw new HttpError(400, `Unknown tool: ${name}`);
}

async function handle(msg: Rpc) {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id ?? null, result });
  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: (msg.params?.protocolVersion as string) ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "yesterword", version: "1.0.0" },
        instructions: "Yesterword turns a team's daily one-line updates into a crossword. Use post_update to add a line for a team, get_puzzle to read its clues.",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      try {
        const text = await call(name, (msg.params?.arguments as Record<string, unknown>) ?? {});
        return reply({ content: [{ type: "text", text }] });
      } catch (e) {
        const text = e instanceof HttpError ? e.message : "Something broke on our side. Try again in a moment.";
        if (!(e instanceof HttpError)) console.error(e);
        return reply({ content: [{ type: "text", text }], isError: true });
      }
    }
    default:
      if (msg.id === undefined) return null; // a notification needs no reply
      return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
  }
}

export default async (req: Request) => {
  if (req.method !== "POST") return new Response("Yesterword MCP endpoint: POST JSON-RPC here (Streamable HTTP).", { status: 405, headers: { allow: "POST" } });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const batch = Array.isArray(body) ? (body as Rpc[]) : [body as Rpc];
  const out = (await Promise.all(batch.map(handle))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? out : out[0]);
};

export const config: Config = { path: "/mcp" };
