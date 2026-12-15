import type { Config, Context } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { ORDER, SETTERS, setPuzzle, type Line, type SetterKey } from "../lib/setter";

const db = () => getDatabase();

const TEAM_DAILY_CAP = 6; // fresh puzzles per team per day
const GLOBAL_DAILY_CAP = Number(process.env.GLOBAL_DAILY_CAP ?? 120); // protects the Free plan's AI credits

type Demo = { slug: string; name: string; lines: [string, string][] };
const DEMOS: Record<string, Demo> = {
  demo: {
    slug: "demo",
    name: "Northwind (demo team)",
    lines: [
      ["Priya", "Finally drained the webhook retry queue after Friday's payments outage, 4,000 events replayed."],
      ["Tom", "Paired with Ana on the onboarding checklist and cut it from eleven steps to six."],
      ["Ana", "Shipped the dark mode toggle in settings and fixed the Safari flicker on the pricing page."],
      ["Sam", "Wrote the pricing migration plan and got legal sign-off on the new invoice footer."],
      ["Leo", "On call: two pager alerts overnight, both from the image resizer running out of memory."],
      ["Mia", "Interviewed five customers about exports; everyone wants spreadsheets, nobody wants PDFs."],
      ["Raj", "Moved the search index to the new cluster, latency down by half on the dashboard."],
    ],
  },
  // Paraphrased from Netlify's public changelog, 8-14 December 2026 (netlify.com/changelog). Not written or endorsed by Netlify.
  "netlify-week": {
    slug: "netlify-week",
    name: "Netlify's week (from the public changelog)",
    lines: [
      ["CLI", "Shipped netlify curl, a curl wrapper that gets agents and scripts through team protection to reach protected deploys."],
      ["MCP", "Gave agents read-only observability in the Netlify MCP, so you can ask why your site started returning errors this morning."],
      ["Agent Runners", "Let you tag other projects with @ in a prompt, so the agent remixes something your team already approved."],
      ["AI Gateway", "Added DeepSeek V4.1 Flash and GPT-6.3 Astra, both with zero configuration and no API keys to manage."],
      ["Database", "New Enterprise databases now start at one compute unit to save credits."],
      ["Server", "Announced the general availability date for Netlify Server: January 7, with free teams paused instead of charged."],
      ["AI Gateway", "Added Meta's Muse Ember 1.1 and Google's Nano Banana 3 image model."],
    ],
  },
};
const DEMO = DEMOS.demo;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function readBody(req: Request) {
  try {
    return (await req.json()) as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Send JSON.");
  }
}

function clean(v: unknown, max: number) {
  return String(v ?? "")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

async function ensureDemo(slug = "demo") {
  const { sql } = db();
  const d = DEMOS[slug];
  const rows = await sql`SELECT id FROM teams WHERE slug = ${d.slug}`;
  if (rows.length) return rows[0].id as number;
  const ins = await sql`INSERT INTO teams (slug, name, is_demo) VALUES (${d.slug}, ${d.name}, TRUE) ON CONFLICT (slug) DO NOTHING RETURNING id`;
  if (!ins.length) return (await sql`SELECT id FROM teams WHERE slug = ${d.slug}`)[0].id as number;
  const id = ins[0].id as number;
  for (const [author, body] of d.lines) {
    await sql`INSERT INTO lines (team_id, author, body, is_sample) VALUES (${id}, ${author}, ${body}, TRUE)`;
  }
  return id;
}

async function getTeam(slug: string) {
  const { sql } = db();
  if (DEMOS[slug]) await ensureDemo(slug);
  const rows = await sql`SELECT id, slug, name, is_demo FROM teams WHERE slug = ${slug}`;
  if (!rows.length) throw new HttpError(404, "No team at this link.");
  return rows[0] as { id: number; slug: string; name: string; is_demo: boolean };
}

function nextSetter(last: string | undefined): SetterKey {
  if (!last) return ORDER[0];
  const i = ORDER.indexOf(last as SetterKey);
  return ORDER[(i + 1) % ORDER.length];
}

async function teamState(slug: string) {
  const { sql } = db();
  const team = await getTeam(slug);
  const [puzzle] = await sql`SELECT id, setter, model, rows, cols, words, line_ids, proposed, passed, latency_ms, created_at FROM puzzles WHERE team_id = ${team.id} ORDER BY created_at DESC LIMIT 1`;
  const lines = puzzle
    ? await sql`SELECT id, author, body, is_sample, created_at FROM lines WHERE id = ANY(${puzzle.line_ids}) ORDER BY id`
    : [];
  const fresh = await sql`SELECT id, author, body, is_sample, created_at FROM lines WHERE team_id = ${team.id} AND created_at > ${puzzle ? puzzle.created_at : new Date(0)} ORDER BY created_at DESC LIMIT 30`;
  const solves = puzzle
    ? await sql`SELECT name, seconds, revealed, stars, created_at FROM solves WHERE puzzle_id = ${puzzle.id} ORDER BY revealed ASC, seconds ASC LIMIT 20`
    : [];
  const [{ count: today }] = await sql`SELECT count(*)::int AS count FROM puzzles WHERE team_id = ${team.id} AND created_at > now() - interval '1 day'`;
  return {
    team,
    puzzle: puzzle
      ? { ...puzzle, setterLabel: SETTERS[puzzle.setter as SetterKey]?.label ?? puzzle.model, provider: SETTERS[puzzle.setter as SetterKey]?.provider }
      : null,
    lines,
    fresh,
    solves,
    nextSetter: { key: nextSetter(puzzle?.setter), ...SETTERS[nextSetter(puzzle?.setter)] },
    puzzlesLeftToday: Math.max(0, TEAM_DAILY_CAP - today),
  };
}

export async function newPuzzle(slug: string, isTest: boolean, force?: string | null) {
  const { sql } = db();
  const team = await getTeam(slug);
  const [{ count: teamToday }] = await sql`SELECT count(*)::int AS count FROM puzzles WHERE team_id = ${team.id} AND created_at > now() - interval '1 day'`;
  if (teamToday >= TEAM_DAILY_CAP) throw new HttpError(429, `This team has set ${TEAM_DAILY_CAP} puzzles today. The setter is resting until tomorrow.`);
  const [{ count: allToday }] = await sql`SELECT count(*)::int AS count FROM puzzles WHERE created_at > now() - interval '1 day'`;
  if (allToday >= GLOBAL_DAILY_CAP) throw new HttpError(429, "Every setter is booked for today. Solve today's puzzle and come back tomorrow.");

  const [last] = await sql`SELECT setter, created_at FROM puzzles WHERE team_id = ${team.id} ORDER BY created_at DESC LIMIT 1`;
  let lines = (await sql`SELECT id, author, body FROM lines WHERE team_id = ${team.id} AND created_at > ${last ? last.created_at : new Date(0)} ORDER BY created_at DESC LIMIT 14`) as Line[];
  if (lines.length < 6) {
    const more = (await sql`SELECT id, author, body FROM lines WHERE team_id = ${team.id} ORDER BY created_at DESC LIMIT 14`) as Line[];
    const have = new Set(lines.map((l) => l.id));
    lines = [...lines, ...more.filter((l) => !have.has(l.id))].slice(0, 14);
  }
  if (lines.length < 3) throw new HttpError(400, "The setter needs at least three updates. Add a line, or share the team link.");

  // test puzzles may name their setter (?test=1&setter=claude), so each model can be checked directly
  const first = isTest && force && force in SETTERS ? (force as SetterKey) : nextSetter(last?.setter);
  const tried: string[] = [];
  let result = null;
  for (const key of [first, nextSetter(first)]) {
    try {
      const r = await setPuzzle(key, lines, Date.now() % 100000);
      tried.push(`${key}: ${r.puzzle.words.length} placed`);
      if (r.puzzle.words.length >= 5) {
        result = r;
        break;
      }
      await sql`INSERT INTO setter_misses (team_id, setter, reason, is_test) VALUES (${team.id}, ${key}, ${`only ${r.puzzle.words.length} answers fit (${r.passed} of ${r.proposed} passed checks)`}, ${isTest})`;
    } catch (e) {
      const reason = (e as Error).message.slice(0, 300);
      tried.push(`${key}: ${reason}`);
      console.error("setter failed", key, e);
      await sql`INSERT INTO setter_misses (team_id, setter, reason, is_test) VALUES (${team.id}, ${key}, ${reason}, ${isTest})`;
    }
  }
  if (!result) throw new HttpError(502, "The setters couldn't build a fair puzzle from these updates. Try adding a more specific line. (" + tried.join("; ") + ")");

  const words = result.puzzle.words.map((w) => ({ answer: w.answer, clue: w.clue, author: w.author, lineId: Number(w.source), row: w.row, col: w.col, dir: w.dir, number: w.number }));
  const lineIds = [...new Set(words.map((w) => w.lineId))];
  await sql`INSERT INTO puzzles (team_id, setter, model, rows, cols, words, line_ids, proposed, passed, checks, latency_ms, is_test)
    VALUES (${team.id}, ${result.setter}, ${result.model}, ${result.puzzle.rows}, ${result.puzzle.cols}, ${JSON.stringify(words)}::jsonb, ${lineIds}, ${result.proposed}, ${result.passed}, ${JSON.stringify(result.checks)}::jsonb, ${result.latencyMs}, ${isTest})`;
  return { ...(await teamState(slug)), tried };
}

async function report(test: boolean) {
  const { sql } = db();
  const rows = await sql`
    SELECT p.setter,
      count(DISTINCT p.id)::int AS puzzles,
      sum(p.proposed)::int AS proposed,
      sum(p.passed)::int AS passed,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY p.latency_ms)::int AS median_ms,
      (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY s.seconds) FROM solves s JOIN puzzles q ON q.id = s.puzzle_id WHERE q.setter = p.setter AND s.revealed = 0 AND q.is_test = ${test})::int AS median_solve_s,
      (SELECT round(avg(s.stars)::numeric, 1) FROM solves s JOIN puzzles q ON q.id = s.puzzle_id WHERE q.setter = p.setter AND s.stars IS NOT NULL AND q.is_test = ${test})::float AS stars,
      (SELECT count(*) FROM solves s JOIN puzzles q ON q.id = s.puzzle_id WHERE q.setter = p.setter AND s.stars IS NOT NULL AND q.is_test = ${test})::int AS ratings
    FROM puzzles p WHERE p.is_test = ${test} GROUP BY p.setter`;
  const fails = await sql`
    SELECT p.setter, f AS check, count(*)::int AS n
    FROM puzzles p, jsonb_array_elements(p.checks) c, jsonb_array_elements_text(c->'failed') f
    WHERE p.is_test = ${test} GROUP BY p.setter, f`;
  const misses = await sql`SELECT setter, count(*)::int AS n FROM setter_misses WHERE is_test = ${test} GROUP BY setter`;
  return ORDER.map((key) => {
    const r = rows.find((x) => x.setter === key);
    return {
      key,
      ...SETTERS[key],
      puzzles: r?.puzzles ?? 0,
      misses: misses.find((m) => m.setter === key)?.n ?? 0,
      proposed: r?.proposed ?? 0,
      passed: r?.passed ?? 0,
      medianMs: r?.median_ms ?? null,
      medianSolveS: r?.median_solve_s ?? null,
      stars: r?.stars ?? null,
      ratings: r?.ratings ?? 0,
      fails: Object.fromEntries(fails.filter((f) => f.setter === key).map((f) => [f.check, f.n])),
    };
  });
}

function slugify(name: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "team";
  return `${base}-${Math.random().toString(36).slice(2, 7)}`;
}

export default async (req: Request, _ctx: Context) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const { sql } = db();
  try {
    // GET /api/teams/:slug
    if (req.method === "GET" && parts[0] === "teams" && parts.length === 2) return json(await teamState(parts[1]));
    // POST /api/teams {name}
    if (req.method === "POST" && parts[0] === "teams" && parts.length === 1) {
      const body = await readBody(req);
      const name = clean(body.name, 40);
      if (name.length < 2) throw new HttpError(400, "Give your team a name.");
      const slug = slugify(name);
      const [team] = await sql`INSERT INTO teams (slug, name) VALUES (${slug}, ${name}) RETURNING id`;
      // "Try it with your line" on the demo: a private copy of the demo team's sample updates plus yours
      if (body.fromDemo) {
        const author = clean(body.author, 24);
        const text = clean(body.body, 200);
        if (author.length < 1) throw new HttpError(400, "Add your name.");
        if (text.length < 12) throw new HttpError(400, "Say a little more: one specific thing you worked on.");
        const from = DEMOS[String(body.fromDemo)] ? String(body.fromDemo) : "demo";
        const demoId = await ensureDemo(from);
        await sql`INSERT INTO lines (team_id, author, body, is_sample, created_at) SELECT ${team.id}, author, body, TRUE, now() - interval '1 minute' FROM lines WHERE team_id = ${demoId} AND is_sample ORDER BY id LIMIT 7`;
        const [line] = await sql`INSERT INTO lines (team_id, author, body) VALUES (${team.id}, ${author}, ${text}) RETURNING id`;
        return json({ slug, lineId: line.id }, 201);
      }
      return json({ slug }, 201);
    }
    // POST /api/teams/:slug/lines {author, body}
    if (req.method === "POST" && parts[0] === "teams" && parts[2] === "lines") {
      const team = await getTeam(parts[1]);
      const body = await readBody(req);
      const author = clean(body.author, 24);
      const text = clean(body.body, 200);
      if (author.length < 1) throw new HttpError(400, "Add your name.");
      if (text.length < 12) throw new HttpError(400, "Say a little more: one specific thing you worked on.");
      const [{ count }] = await sql`SELECT count(*)::int AS count FROM lines WHERE team_id = ${team.id} AND created_at > now() - interval '1 day'`;
      if (count >= 60) throw new HttpError(429, "This team has posted 60 lines today.");
      await sql`INSERT INTO lines (team_id, author, body) VALUES (${team.id}, ${author}, ${text})`;
      return json(await teamState(parts[1]), 201);
    }
    // POST /api/teams/:slug/puzzles
    if (req.method === "POST" && parts[0] === "teams" && parts[2] === "puzzles") {
      return json(await newPuzzle(parts[1], url.searchParams.get("test") === "1", url.searchParams.get("setter")), 201);
    }
    // POST /api/puzzles/:id/solves {name, seconds, revealed, stars}
    if (req.method === "POST" && parts[0] === "puzzles" && parts[2] === "solves") {
      const id = Number(parts[1]);
      const body = await readBody(req);
      const name = clean(body.name, 24) || "Someone";
      const seconds = Math.max(1, Math.min(36000, Math.round(Number(body.seconds) || 0)));
      const revealed = Math.max(0, Math.min(50, Math.round(Number(body.revealed) || 0)));
      const stars = body.stars == null ? null : Math.max(1, Math.min(5, Math.round(Number(body.stars))));
      const exists = await sql`SELECT id FROM puzzles WHERE id = ${id}`;
      if (!exists.length) throw new HttpError(404, "No such puzzle.");
      await sql`INSERT INTO solves (puzzle_id, name, seconds, revealed, stars) VALUES (${id}, ${name}, ${seconds}, ${revealed}, ${stars})`;
      return json({ ok: true }, 201);
    }
    // GET /api/report
    if (req.method === "GET" && parts[0] === "report") return json({ setters: await report(false), tests: await report(true) });
    throw new HttpError(404, "Not found.");
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Something broke on our side. Try again in a moment." }, 500);
  }
};

export const config: Config = { path: ["/api/teams", "/api/teams/*", "/api/puzzles/*", "/api/report"] };
void DEMO;
