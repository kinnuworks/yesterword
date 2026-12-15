import type { Config, Context } from "@netlify/functions";
import { createHash, randomBytes } from "node:crypto";
import { getDatabase } from "@netlify/database";
import { ORDER, SETTERS, setPuzzle, type Line, type SetterKey } from "../lib/setter";

const db = () => getDatabase();

const TEAM_DAILY_CAP = 6; // fresh puzzles per team per day
const TEAM_DAILY_ATTEMPTS = 8; // puzzle requests per team per day, failed ones included
const WHO_DAILY_ATTEMPTS = 10; // puzzle requests per visitor per day
const WHO_DAILY_TEAMS = 6; // teams created per visitor per day
// The Free plan's credits must keep the site live through 31 December, so AI calls have a daily and a total budget.
const GLOBAL_DAILY_ATTEMPTS = Number(process.env.GLOBAL_DAILY_CAP ?? 15);
const TOTAL_ATTEMPTS = Number(process.env.TOTAL_ATTEMPT_CAP ?? 80);

const has = (o: object, k: unknown) => typeof k === "string" && Object.hasOwn(o, k);

// a salted hash of the caller's IP, used only for rate limits
function whoOf(ctx: Context | undefined) {
  const ip = ctx?.ip ?? "unknown";
  return createHash("sha256").update(`yesterword:${process.env.SITE_ID ?? ""}:${ip}`).digest("hex").slice(0, 24);
}
// our own test runs send this header; their puzzles are kept out of the visitor report card
function isTestRequest(req: Request) {
  const t = process.env.YW_TEST_TOKEN;
  return !!t && req.headers.get("x-yesterword-test") === t;
}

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

export class HttpError extends Error {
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
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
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

export async function getTeam(slug: string) {
  const { sql } = db();
  if (has(DEMOS, slug)) await ensureDemo(slug);
  const rows = await sql`SELECT id, slug, name, is_demo FROM teams WHERE slug = ${slug}`;
  if (!rows.length) throw new HttpError(404, "This team link doesn't exist. Check the link, or start a team.");
  return rows[0] as { id: number; slug: string; name: string; is_demo: boolean };
}

function nextSetter(last: string | undefined): SetterKey {
  if (!last) return ORDER[0];
  const i = ORDER.indexOf(last as SetterKey);
  return ORDER[(i + 1) % ORDER.length];
}

export async function teamState(slug: string) {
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
  // A streak is the run of consecutive days (UTC) on which a name posted a time in this team, still alive if it reaches yesterday.
  const streakRows = solves.length
    ? await sql`
      WITH d AS (
        SELECT DISTINCT s.name, (s.created_at AT TIME ZONE 'UTC')::date AS day
        FROM solves s JOIN puzzles p ON p.id = s.puzzle_id
        WHERE p.team_id = ${team.id} AND s.name = ANY(${solves.map((x) => x.name)})
      ), g AS (
        SELECT name, day, day - (row_number() OVER (PARTITION BY name ORDER BY day))::int AS grp FROM d
      )
      SELECT name, count(*)::int AS streak FROM g GROUP BY name, grp
      HAVING max(day) >= (now() AT TIME ZONE 'UTC')::date - 1`
    : [];
  const streaks = new Map(streakRows.map((r) => [r.name as string, r.streak as number]));
  return {
    team,
    puzzle: puzzle
      ? { ...puzzle, setterLabel: SETTERS[puzzle.setter as SetterKey]?.label ?? puzzle.model, provider: SETTERS[puzzle.setter as SetterKey]?.provider }
      : null,
    lines,
    fresh,
    solves: solves.map((x) => ({ ...x, streak: streaks.get(x.name) ?? 1 })),
    nextSetter: { key: nextSetter(puzzle?.setter), ...SETTERS[nextSetter(puzzle?.setter)] },
    setters: ORDER.map((key) => ({ key, label: SETTERS[key].label, provider: SETTERS[key].provider })),
    puzzlesLeftToday: Math.max(0, TEAM_DAILY_CAP - today),
  };
}

type PuzzleOpts = { isTest: boolean; force?: string | null; who: string };

export async function newPuzzle(slug: string, opts: PuzzleOpts) {
  const { sql } = db();
  const { isTest, force, who } = opts;
  const team = await getTeam(slug);
  const [{ count: teamToday }] = await sql`SELECT count(*)::int AS count FROM puzzles WHERE team_id = ${team.id} AND created_at > now() - interval '1 day'`;
  if (teamToday >= TEAM_DAILY_CAP) throw new HttpError(429, `This team has set ${TEAM_DAILY_CAP} puzzles today. The setter is resting until tomorrow.`);

  const [last] = await sql`SELECT setter, created_at FROM puzzles WHERE team_id = ${team.id} ORDER BY created_at DESC LIMIT 1`;
  // a demo team's puzzle is the same for everyone and changes at most once a day
  if (team.is_demo && !isTest && last && Date.now() - new Date(last.created_at).getTime() < 20 * 3600 * 1000)
    throw new HttpError(403, "The demo puzzle is the same for everyone today. Use the form on the demo page to get your own copy with your line in it.");
  let lines = (await sql`SELECT id, author, body FROM lines WHERE team_id = ${team.id} AND created_at > ${last ? last.created_at : new Date(0)} ORDER BY created_at DESC LIMIT 14`) as Line[];
  if (lines.length < 6) {
    const more = (await sql`SELECT id, author, body FROM lines WHERE team_id = ${team.id} ORDER BY created_at DESC LIMIT 14`) as Line[];
    const have = new Set(lines.map((l) => l.id));
    lines = [...lines, ...more.filter((l) => !have.has(l.id))].slice(0, 14);
  }
  if (lines.length < 3) throw new HttpError(400, "The setter needs at least three updates. Add a line, or share the team link.");

  // Reserve an attempt before calling any model, then count everything up to and including it,
  // so failed attempts count and parallel requests can't all pass the check at once.
  const [attempt] = await sql`INSERT INTO attempts (team_id, who) VALUES (${team.id}, ${who}) RETURNING id`;
  const [{ total }] = await sql`SELECT count(*)::int AS total FROM attempts WHERE id <= ${attempt.id}`;
  const [c] = await sql`SELECT count(*)::int AS g,
      count(*) FILTER (WHERE team_id = ${team.id})::int AS t,
      count(*) FILTER (WHERE who = ${who})::int AS w
    FROM attempts WHERE created_at > now() - interval '1 day' AND id <= ${attempt.id}`;
  const over =
    total > TOTAL_ATTEMPTS ? "The setters have used this month's AI budget. Every puzzle already set still plays, and new puzzles return on 31 December."
    : c.g > GLOBAL_DAILY_ATTEMPTS ? "Every setter is booked for today. Solve today's puzzle and come back tomorrow."
    : c.t > TEAM_DAILY_ATTEMPTS ? "This team has asked for enough puzzles today. The setter is resting until tomorrow."
    : !isTest && who !== "scheduled" && c.w > WHO_DAILY_ATTEMPTS ? "You've asked for a lot of puzzles today. Solve one, and come back tomorrow for more."
    : null;
  if (over) {
    await sql`DELETE FROM attempts WHERE id = ${attempt.id}`;
    throw new HttpError(429, over);
  }

  // test puzzles may name their setter (?test=1&setter=claude), so each model can be checked directly
  const first = isTest && has(SETTERS, force) ? (force as SetterKey) : nextSetter(last?.setter);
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
  if (!result) throw new HttpError(502, "The setters couldn't build a fair puzzle from these updates. Try adding a more specific line.");

  const words = result.puzzle.words.map((w) => ({ answer: w.answer, clue: w.clue, author: w.author, lineId: Number(w.source), row: w.row, col: w.col, dir: w.dir, number: w.number }));
  const lineIds = [...new Set(words.map((w) => w.lineId))];
  await sql`INSERT INTO puzzles (team_id, setter, model, rows, cols, words, line_ids, proposed, passed, checks, latency_ms, is_test)
    VALUES (${team.id}, ${result.setter}, ${result.model}, ${result.puzzle.rows}, ${result.puzzle.cols}, ${JSON.stringify(words)}::jsonb, ${lineIds}, ${result.proposed}, ${result.passed}, ${JSON.stringify(result.checks)}::jsonb, ${result.latencyMs}, ${isTest})`;
  return { ...(await teamState(slug)), ...(isTest ? { tried } : {}) };
}

export async function addLine(slug: string, rawAuthor: unknown, rawBody: unknown) {
  const { sql } = db();
  const team = await getTeam(slug);
  const author = clean(rawAuthor, 24);
  const text = clean(rawBody, 200);
  if (author.length < 1) throw new HttpError(400, "Add your name.");
  if (text.length < 12) throw new HttpError(400, "Say a little more: one specific thing you worked on.");
  // demo teams stay as they are for every visitor; the site's form makes a private copy instead
  if (team.is_demo) throw new HttpError(403, "Demo teams are read-only. Start your own team, or use the form on the demo page to get a copy with your line in it.");
  const [{ count }] = await sql`SELECT count(*)::int AS count FROM lines WHERE team_id = ${team.id} AND created_at > now() - interval '1 day'`;
  if (count >= 60) throw new HttpError(429, "This team has posted 60 lines today.");
  const [line] = await sql`INSERT INTO lines (team_id, author, body) VALUES (${team.id}, ${author}, ${text}) RETURNING id`;
  return line.id as number;
}

// The report card's main query, shown on the page as it runs ($1 is true for our own test puzzles).
export const REPORT_SQL = `SELECT p.setter,
  count(DISTINCT p.id) AS puzzles,
  sum(p.proposed) AS proposed,
  sum(p.passed) AS passed,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY p.latency_ms) AS median_ms,
  (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY s.seconds)
     FROM solves s JOIN puzzles q ON q.id = s.puzzle_id
     WHERE q.setter = p.setter AND s.revealed = 0 AND q.is_test = $1) AS median_solve_s,
  (SELECT round(avg(s.stars), 1)
     FROM solves s JOIN puzzles q ON q.id = s.puzzle_id
     WHERE q.setter = p.setter AND s.stars IS NOT NULL AND q.is_test = $1) AS stars
FROM puzzles p WHERE p.is_test = $1 GROUP BY p.setter;`;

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
  return `${base}-${randomBytes(6).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
}

export default async (req: Request, ctx: Context) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const { sql } = db();
  const who = whoOf(ctx);
  try {
    // GET /api/teams/:slug
    if (req.method === "GET" && parts[0] === "teams" && parts.length === 2) return json(await teamState(parts[1]));
    // POST /api/teams {name}
    if (req.method === "POST" && parts[0] === "teams" && parts.length === 1) {
      const body = await readBody(req);
      const name = clean(body.name, 40);
      if (name.length < 2) throw new HttpError(400, "Give your team a name of at least two characters.");
      const author = clean(body.author, 24);
      const text = clean(body.body, 200);
      if (body.fromDemo) {
        if (author.length < 1) throw new HttpError(400, "Add your name.");
        if (text.length < 12) throw new HttpError(400, "Say a little more: one specific thing you worked on.");
      }
      const [{ count: mine }] = await sql`SELECT count(*)::int AS count FROM teams WHERE who = ${who} AND created_at > now() - interval '1 day'`;
      if (mine >= WHO_DAILY_TEAMS && !isTestRequest(req)) throw new HttpError(429, "You've started a lot of teams today. Share one of them, and come back tomorrow for more.");
      const slug = slugify(name);
      const [team] = await sql`INSERT INTO teams (slug, name, who) VALUES (${slug}, ${name}, ${who}) RETURNING id`;
      // "Try it with your line" on the demo: a private copy of the demo team's sample updates plus yours
      if (body.fromDemo) {
        const from = has(DEMOS, body.fromDemo) ? String(body.fromDemo) : "demo";
        const demoId = await ensureDemo(from);
        await sql`INSERT INTO lines (team_id, author, body, is_sample, created_at) SELECT ${team.id}, author, body, TRUE, now() - interval '1 minute' FROM lines WHERE team_id = ${demoId} AND is_sample ORDER BY id LIMIT 7`;
        const [line] = await sql`INSERT INTO lines (team_id, author, body) VALUES (${team.id}, ${author}, ${text}) RETURNING id`;
        return json({ slug, lineId: line.id }, 201);
      }
      return json({ slug }, 201);
    }
    // POST /api/teams/:slug/lines {author, body}
    if (req.method === "POST" && parts[0] === "teams" && parts[2] === "lines") {
      const body = await readBody(req);
      await addLine(parts[1], body.author, body.body);
      return json(await teamState(parts[1]), 201);
    }
    // POST /api/teams/:slug/puzzles
    if (req.method === "POST" && parts[0] === "teams" && parts[2] === "puzzles") {
      const test = isTestRequest(req);
      return json(await newPuzzle(parts[1], { isTest: test, force: url.searchParams.get("setter"), who }), 201);
    }
    // POST /api/puzzles/:id/solves {name, seconds, revealed, stars}
    if (req.method === "POST" && parts[0] === "puzzles" && parts[2] === "solves") {
      const id = Number(parts[1]);
      if (!Number.isInteger(id) || id < 1) throw new HttpError(404, "No such puzzle.");
      const body = await readBody(req);
      const name = clean(body.name, 24) || "Someone";
      const seconds = Math.max(1, Math.min(36000, Math.round(Number(body.seconds) || 0)));
      const revealed = Math.max(0, Math.min(50, Math.round(Number(body.revealed) || 0)));
      const stars = body.stars == null ? null : Math.max(1, Math.min(5, Math.round(Number(body.stars))));
      const exists = await sql`SELECT id FROM puzzles WHERE id = ${id}`;
      if (!exists.length) throw new HttpError(404, "No such puzzle.");
      // one time per device per puzzle, so a script can't flood a board or the setter ratings
      const dupe = await sql`SELECT 1 FROM solves WHERE puzzle_id = ${id} AND who = ${who} LIMIT 1`;
      if (dupe.length) throw new HttpError(409, "A time for this puzzle was already posted from this device.");
      await sql`INSERT INTO solves (puzzle_id, name, seconds, revealed, stars, who) VALUES (${id}, ${name}, ${seconds}, ${revealed}, ${stars}, ${who})`;
      return json({ ok: true }, 201);
    }
    // GET /api/report
    if (req.method === "GET" && parts[0] === "report") {
      const t0 = performance.now();
      const setters = await report(false);
      const ms = Math.round(performance.now() - t0);
      return json({ setters, tests: await report(true), query: { sql: REPORT_SQL, ms } });
    }
    throw new HttpError(404, "Not found.");
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Something broke on our side. Try again in a moment." }, 500);
  }
};

export const config: Config = { path: ["/api/teams", "/api/teams/*", "/api/puzzles/*", "/api/report"] };
void DEMO;
