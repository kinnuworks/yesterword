import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type SetterStats, type TeamState } from "./api";
import { Crossword, type Progress } from "./Crossword";

function useRoute() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  const go = useCallback((p: string) => {
    history.pushState(null, "", p);
    setPath(p);
    scrollTo(0, 0);
  }, []);
  return { path, go };
}

// a 3x3 crossword corner: the logo, drawn in the page's own colours
function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 30 30" aria-hidden="true">
      <rect x="1" y="1" width="28" height="28" rx="3" className="bm-frame" />
      <rect x="10.33" y="10.33" width="9.33" height="9.33" className="bm-block" />
      <rect x="19.66" y="19.66" width="9.33" height="9.33" className="bm-block" />
      <path d="M10.33 1v28M19.66 1v28M1 10.33h28M1 19.66h28" className="bm-line" />
    </svg>
  );
}

// the masthead's big serif wordmark, which the puzzle window overlaps
function HeroArt() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="art-wordmark">Yesterword</div>
    </div>
  );
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function App() {
  const { path, go } = useRoute();
  let page;
  if (path === "/setters") page = <Setters />;
  else if (path === "/new") page = <NewTeam go={go} />;
  else if (path.startsWith("/t/")) page = <Team key={path} slug={path.slice(3).split("/")[0]} go={go} />;
  else page = <Team key="demo" slug="demo" go={go} />;
  return (
    <div className="app">
      <header className="top">
        <div className="top-in">
          <a
            className="brand"
            href="/"
            onClick={(e) => {
              e.preventDefault();
              go("/");
            }}
          >
            <BrandMark />
            <span className="brand-name">Yesterword</span>
          </a>
          <nav className="nav">
            <a href="/" className={path === "/" || path.startsWith("/t/") ? "is-on" : ""} onClick={(e) => (e.preventDefault(), go("/"))}>
              Today's puzzle
            </a>
            <a href="/setters" className={path === "/setters" ? "is-on" : ""} onClick={(e) => (e.preventDefault(), go("/setters"))}>
              <span className="long">AI setter report card</span>
              <span className="short">AI report card</span>
            </a>
            <a href="/new" className="nav-cta" onClick={(e) => (e.preventDefault(), go("/new"))}>
              <span className="long">Start your team</span><span className="short">New team</span>
            </a>
          </nav>
        </div>
      </header>
      {page}
      <footer className="foot">
        <div className="foot-in">
          <span className="foot-brand">
            <BrandMark /> Yesterword
          </span>
          <p>
            Clues are written by AI models through Netlify AI Gateway. Teams, updates, puzzles and solves are stored in Netlify Database. Yesterword keeps the names and lines you type, your solve times and a hashed IP for rate limits; no accounts, cookies or analytics.
          </p>
        </div>
      </footer>
    </div>
  );
}

function Team({ slug, go }: { slug: string; go: (p: string) => void }) {
  const [state, setState] = useState<TeamState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setting, setSetting] = useState(false);
  const [mine, setMine] = useState<Set<number>>(new Set());

  const load = useCallback(() => {
    setMine(new Set(JSON.parse(localStorage.getItem(`mine:${slug}`) ?? "[]") as number[]));
    api.team(slug).then(setState, (e) => setError(e.message));
  }, [slug]);
  useEffect(load, [load]);

  async function freshPuzzle() {
    setSetting(true);
    setError(null);
    try {
      const myIds = new Set(JSON.parse(localStorage.getItem(`mine:${slug}`) ?? "[]") as number[]);
      const s = await api.newPuzzle(slug);
      setState(s);
      setMine(myIds);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSetting(false);
    }
  }

  // set the first puzzle for a team that has lines but no puzzle yet (the demo on first visit)
  const autoSet = useRef(false);
  useEffect(() => {
    if (state && !state.puzzle && state.fresh.length >= 3 && !autoSet.current && !setting) {
      autoSet.current = true;
      freshPuzzle();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // ?state=loading|error|setting|nopuzzle shows that state on purpose, for design review
  const forced = new URLSearchParams(location.search).get("state");
  if (forced === "loading" || (!state && !error))
    return (
      <main className="page state-page">
        <div className="state-card is-loading" role="status">
          <span className="state-grid" aria-hidden="true">
            {Array.from({ length: 9 }, (_, i) => (
              <i key={i} />
            ))}
          </span>
          <p>Opening the paper…</p>
        </div>
      </main>
    );
  if (forced === "error" || (error && !state))
    return (
      <main className="page state-page">
        <div className="state-card" role="alert">
          <p className="error">{error ?? "Something broke on our side. Try again in a moment."}</p>
          <p>
            <a href="/new" onClick={(e) => (e.preventDefault(), go("/new"))}>
              Start a team
            </a>{" "}
            or{" "}
            <a href="/" onClick={(e) => (e.preventDefault(), go("/"))}>
              play the sample puzzle
            </a>
            .
          </p>
        </div>
      </main>
    );
  if (!state) return null;

  const shareUrl = `${location.origin}/t/${state.team.slug}`;
  return (
    <main className={`page team${state.team.is_demo ? " is-demo" : ""}`}>
      <section className="hero">
        <HeroArt />
        <div className="hero-copy">
          <h1>
            {state.team.is_demo ? (
              <>
                Yesterday's work, as a crossword.
              </>
            ) : (
              state.team.name
            )}
          </h1>
          <p className="hero-why">
            {state.team.is_demo
              ? "Each teammate posts one line about their day. An AI model turns the lines into a crossword through Netlify AI Gateway, a fresh one each morning there are new lines, and Netlify Database keeps the team's lines, puzzles and times."
              : "Yesterday's work, as a crossword. Clues are written by AI models through Netlify AI Gateway."}
          </p>
        </div>
        {state.team.is_demo && (
          <div className="papers" role="tablist">
            <a role="tab" aria-selected={slug === "demo"} className={slug === "demo" ? "on" : ""} href="/" onClick={(e) => (e.preventDefault(), go("/"))}>
              Northwind<span className="long">, a sample team</span>
            </a>
            <a role="tab" aria-selected={slug === "netlify-week"} className={slug === "netlify-week" ? "on" : ""} href="/t/netlify-week" onClick={(e) => (e.preventDefault(), go("/t/netlify-week"))}>
              Netlify's week (unofficial)<span className="long">, from the public changelog</span>
            </a>
          </div>
        )}
      </section>

      <div className="desk">
      {(setting || forced === "setting") && <SetterAtWork label={state.nextSetter.label} provider={state.nextSetter.provider} />}

      {!setting && forced !== "setting" && forced !== "nopuzzle" && state.puzzle && (
        <Puzzle key={state.puzzle.id} state={state} mine={mine} onSolved={load} />
      )}

      {!setting && (!state.puzzle || forced === "nopuzzle") && (
        <div className="state-card empty-card" data-testid="no-puzzle">
          <p>
            No puzzle yet. The AI setter needs at least three updates; this team has {state.fresh.length}.
          </p>
          {!state.team.is_demo && (
            <p>
              Send this link to your team so each person adds a line: <code>{shareUrl}</code>
            </p>
          )}
        </div>
      )}

      {error && <p className="error">{error}</p>}
      </div>

      {state.team.is_demo ? (
        <p className="demo-note">
          {slug === "netlify-week"
            ? "Seven of Netlify's changelog entries from 8 to 14 December, paraphrased as one-line team updates (not written by Netlify). Solve it to see what shipped."
            : "A sample team's updates, set as a crossword by an AI model. Play it, or put your own line in a fresh puzzle."}{" "}
          <a href="#addline" className="jump">Add your line ↓</a>
        </p>
      ) : state.puzzle && forced !== "nopuzzle" ? (
        <p className="demo-note">
          Share this link with your team: <code>{shareUrl}</code>
        </p>
      ) : null}

      <AddLine
        state={state}
        setting={setting}
        onAdded={(s, id) => {
          setState(s);
          const ids = JSON.parse(localStorage.getItem(`mine:${slug}`) ?? "[]") as number[];
          localStorage.setItem(`mine:${slug}`, JSON.stringify([...ids, id]));
        }}
        onSet={freshPuzzle}
        go={go}
      />
      {state.team.is_demo && (
        <p className="muted center">
          Want this for your own team?{" "}
          <a href="/new" onClick={(e) => (e.preventDefault(), go("/new"))}>
            Start a team
          </a>{" "}
          and share the link.
        </p>
      )}
    </main>
  );
}

function SetterAtWork({ label, provider }: { label: string; provider: string }) {
  const steps = [
    `Sending today's updates to ${label} (${provider}) through Netlify AI Gateway`,
    "Picking the telling word from each update",
    "Writing the clues",
    "Checking every answer against its update",
    "Fitting the words into a grid",
  ];
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => Math.min(x + 1, steps.length - 1)), 2600);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <section className="setting" data-testid="setting">
      <h2>{label} is setting your puzzle…</h2>
      <ol>
        {steps.map((s, n) => (
          <li key={s} className={n < i ? "done" : n === i ? "now" : ""}>
            {s}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Puzzle({ state, mine, onSolved }: { state: TeamState; mine: Set<number>; onSolved: () => void }) {
  const p = state.puzzle!;
  const lineById = useMemo(() => new Map(state.lines.map((l) => [l.id, l])), [state.lines]);
  const [progress, setProgress] = useState<Progress>({ solved: new Set(), revealed: new Set(), complete: false });
  const startKey = `start:${p.id}`;
  const [start] = useState(() => {
    const s = Number(localStorage.getItem(startKey));
    if (s) return s;
    const now = Date.now();
    localStorage.setItem(startKey, String(now));
    return now;
  });
  const doneKey = `done:${p.id}`;
  const [finishedAt, setFinishedAt] = useState<number | null>(() => Number(localStorage.getItem(doneKey)) || null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (finishedAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [finishedAt]);
  useEffect(() => {
    if (progress.complete && !finishedAt) {
      const t = Date.now();
      localStorage.setItem(doneKey, String(t));
      setFinishedAt(t);
    }
  }, [progress.complete, finishedAt, doneKey]);
  const seconds = Math.max(0, Math.round(((finishedAt ?? now) - start) / 1000));

  const unfolded = p.words
    .map((w, i) => ({ w, i }))
    .filter(({ i }) => progress.solved.has(i))
    .map(({ w }) => w);
  const seenLines = new Set<number>();
  const mineInPuzzle = p.words.filter((w) => mine.has(w.lineId));

  return (
    <section className="puzzle" data-testid="puzzle">
      <div className="win-bar">
        <span className="win-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="win-title">
          {state.team.name}
          <span className="win-date"> · {new Date(p.created_at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</span>
        </span>
        <span className="timer" data-testid="timer">
          {fmt(seconds)}
        </span>
      </div>
      <div className="byline">
        <span>
          Set by <strong>{p.setterLabel}</strong> ({p.provider}) via Netlify AI Gateway<span className="byline-count"> · {p.words.length} answers from{" "}
          {new Set(p.words.map((w) => w.lineId)).size} updates</span>
        </span>
      </div>
      <p className="rotation" data-testid="rotation">
        Three AI setters from three providers take turns through the one gateway:{" "}
        {state.setters.map((x, i) => (
          <span key={x.key}>
            {i > 0 && " · "}
            <span className={x.key === p.setter ? "is-now" : ""}>{x.label}</span>
          </span>
        ))}
        . Next up: {state.nextSetter.label}.{" "}
        <a href="/setters">How each one scores</a>
      </p>
      {mineInPuzzle.length > 0 && (
        <p className="mine-note">
          Your update made it in: {mineInPuzzle.map((w) => `${w.number} ${w.dir}`).join(", ")} (highlighted).
        </p>
      )}
      <Crossword
        rows={p.rows}
        cols={p.cols}
        words={p.words}
        storageKey={`grid:${p.id}`}
        onProgress={setProgress}
        highlightLineIds={mine}
      />
      <div className="unfold" data-testid="unfold">
        <h3>
          What the team did <span className="muted">({progress.solved.size} of {p.words.length} solved)</span>
        </h3>
        {unfolded.length === 0 && <p className="muted">Solve a word and the update behind it opens here.</p>}
        <ul>
          {unfolded.map((w) => {
            if (seenLines.has(w.lineId)) return null;
            seenLines.add(w.lineId);
            const l = lineById.get(w.lineId);
            if (!l) return null;
            return (
              <li key={w.lineId} className="line">
                <strong>{l.author}</strong> <Marked text={l.body} words={unfolded.filter((u) => u.lineId === w.lineId).map((u) => u.answer)} />
              </li>
            );
          })}
        </ul>
      </div>
      {progress.complete && (
        <Finish
          puzzleId={p.id}
          seconds={seconds}
          revealed={progress.revealed.size}
          solves={state.solves}
          onSaved={onSolved}
          share={[
            `Yesterword · ${state.team.name}`,
            `Solved in ${fmt(seconds)}${progress.revealed.size ? `, ${progress.revealed.size} of ${p.words.length} revealed` : ", nothing revealed"}`,
            `Clues by ${p.setterLabel} via Netlify AI Gateway`,
            state.team.slug === "demo" ? location.origin : `${location.origin}/t/${state.team.slug}`,
          ].join("\n")}
        />
      )}
      {!progress.complete && state.solves.length > 0 && <Board solves={state.solves} />}
    </section>
  );
}

// the update with each solved answer marked where it came from
function Marked({ text, words }: { text: string; words: string[] }) {
  const esc = words.filter(Boolean).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!esc.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${esc.join("|")})`, "gi"));
  return (
    <>
      {parts.map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}
    </>
  );
}

function Finish({ puzzleId, seconds, revealed, solves, onSaved, share }: { puzzleId: number; seconds: number; revealed: number; solves: TeamState["solves"]; onSaved: () => void; share: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(share);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setErr("Your browser didn't allow copying. Select the text below instead.");
    }
  }
  const savedKey = `saved:${puzzleId}`;
  const [saved, setSaved] = useState(() => !!localStorage.getItem(savedKey));
  const [name, setName] = useState(() => localStorage.getItem("name") ?? "");
  const [stars, setStars] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    try {
      localStorage.setItem("name", name);
      await api.solve(puzzleId, { name: name || "Someone", seconds, revealed, stars });
      localStorage.setItem(savedKey, "1");
      setSaved(true);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  const boxRef = useRef<HTMLDivElement>(null);
  // the finish box sits below the clue lists, so bring it into view when the last word goes in
  useEffect(() => {
    if (!saved) boxRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);
  return (
    <div className="finish" data-testid="finish" ref={boxRef}>
      <h3>
        Solved in {fmt(seconds)}
        {revealed ? ` with ${revealed} revealed` : ""}.
      </h3>
      {!saved ? (
        <div className="finish-form">
          <input placeholder="Your name" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
          <span className="muted rate-label">Rate the clues</span>
          <span className="stars" aria-label="Rate the setter">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" className={stars && n <= stars ? "on" : ""} onClick={() => setStars(n)} aria-label={`${n} stars`}>
                ★
              </button>
            ))}
          </span>
          <button type="button" className="primary" onClick={save}>
            Post my time
          </button>
          {err && <p className={/already posted/i.test(err) ? "muted" : "error"}>{err}</p>}
        </div>
      ) : (
        <p className="muted">Your time is on the board.</p>
      )}
      <div className="share" data-testid="share">
        <button type="button" className="ghost-btn" onClick={copy}>{copied ? "Copied" : "Copy result for your team chat"}</button>
        <pre className="share-text">{share}</pre>
      </div>
      <Board solves={solves} />
    </div>
  );
}

function Board({ solves }: { solves: TeamState["solves"] }) {
  if (!solves.length) return null;
  return (
    <div className="board">
      <h3>Today's board</h3>
      <ol>
        {solves.map((s, i) => (
          <li key={i}>
            <span>{s.name}</span>
            <span>
              {fmt(s.seconds)}
              {s.revealed ? ` · ${s.revealed} revealed` : ""}
              {` · ${s.streak}-day streak`}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function AddLine({ state, setting, onAdded, onSet, go }: { state: TeamState; setting: boolean; onAdded: (s: TeamState, id: number) => void; onSet: () => void; go: (p: string) => void }) {
  const [author, setAuthor] = useState(() => localStorage.getItem("name") ?? "");
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      localStorage.setItem("name", author);
      if (state.team.is_demo) {
        const { slug, lineId } = await api.tryWithLine(state.team.slug, state.team.slug === "netlify-week" ? "Netlify's week" : "Northwind", author, body);
        localStorage.setItem(`mine:${slug}`, JSON.stringify([lineId]));
        go(`/t/${slug}`);
        return;
      }
      const s = await api.addLine(state.team.slug, author, body);
      const mineLine = s.fresh.find((l) => l.author === author.trim() && l.body === body.trim().replace(/\s+/g, " "));
      onAdded(s, mineLine?.id ?? -1);
      setBody("");
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const newLines = state.fresh.filter((l) => !l.is_sample);
  return (
    <section className="addline" id="addline" data-testid="addline">
      <h2>What did you work on today?</h2>
      <p className="muted">
        {state.team.is_demo
          ? "One specific line. You'll get your own copy of this demo team with your line added, and an AI setter puts it in a fresh puzzle within seconds."
          : "One specific line. The next puzzle turns it into a clue for your team."}
      </p>
      <form onSubmit={add}>
        <input placeholder="Your name" value={author} maxLength={24} onChange={(e) => setAuthor(e.target.value)} required />
        <input
          placeholder="e.g. Rewrote the release checklist so deploys need one approval, not three"
          value={body}
          maxLength={200}
          onChange={(e) => setBody(e.target.value)}
          required
          data-testid="line-input"
        />
        <button type="submit" disabled={busy || setting}>
          {busy ? "Adding…" : state.team.is_demo ? "Put my line in a puzzle" : "Add my line"}
        </button>
      </form>
      {err && <p className="error">{err}</p>}
      {newLines.length > 0 && (
        <div className="fresh">
          <p>
            {newLines.length} new {newLines.length === 1 ? "line" : "lines"} since this puzzle was set:
          </p>
          <ul>
            {newLines.slice(0, 6).map((l) => (
              <li key={l.id}>
                <strong>{l.author}</strong> {l.body}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!state.team.is_demo && <div className="setnext">
        <button type="button" className="primary" onClick={onSet} disabled={setting || state.puzzlesLeftToday === 0 || (!state.puzzle && state.fresh.length < 3)} data-testid="set-puzzle">
          Set a fresh puzzle now
        </button>
        <span className="muted">
          Next AI setter: <strong>{state.nextSetter.label}</strong> ({state.nextSetter.provider}). {state.puzzlesLeftToday} fresh{" "}
          {state.puzzlesLeftToday === 1 ? "puzzle" : "puzzles"} left today for this team.
        </span>
      </div>}
    </section>
  );
}

function NewTeam({ go }: { go: (p: string) => void }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { slug } = await api.createTeam(name);
      go(`/t/${slug}`);
    } catch (e2) {
      setErr((e2 as Error).message);
      setBusy(false);
    }
  }
  return (
    <main className="page narrow">
      <h1>Start your team's Yesterword</h1>
      <ol className="how">
        <li>Name your team and share the link. No accounts.</li>
        <li>Each person adds one line about their day.</li>
        <li>Once there are three lines, set the puzzle. Solving it is how you catch up on what everyone did.</li>
      </ol>
      <form onSubmit={create} className="newteam">
        <input placeholder="Team name" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={40} required />
        <button className="primary" disabled={busy}>
          {busy ? "Creating…" : "Create team link"}
        </button>
      </form>
      {err && <p className="error">{err}</p>}
    </main>
  );
}

const checkNames: Record<string, string> = {
  one_word_3_to_12_letters: "not one 3–12 letter word",
  cites_a_real_update: "cited no real update",
  answer_from_its_update: "answer not in its update",
  not_a_person_name: "answer was a person's name",
  answer_not_in_clue: "answer given away in the clue",
  short_clue: "clue too long",
  no_duplicates: "duplicate answer",
};

function Setters() {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.report>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.report().then(setData, (e) => setErr(e.message));
  }, []);
  return (
    <main className="page setters">
      <h1>AI setter report card</h1>
      <p className="muted">
        The "setter" is the AI model that picks the answers and writes the clues. Three models from three providers take turns, all called through Netlify AI Gateway with no API keys in this app, so no team depends on one provider and you can see which one your team rates highest. If a setter errors or can't fit five answers, the next one steps in. Each proposed answer is checked automatically before it can go in the grid; these numbers come straight from Netlify Database. Puzzles set by visitors and our own test puzzles are counted in separate tables.
      </p>
      {err && <p className="error">{err}</p>}
      {!data && !err && <p className="muted">Loading…</p>}
      {data && (
        <>
          <h2>Puzzles set by visitors</h2>
          {data.setters.every((s) => s.puzzles === 0) ? (
            <p className="muted" data-testid="report-empty">No visitor has set a puzzle yet. Add your line on the front page and yours will be the first counted here.</p>
          ) : (
            <ReportTable rows={data.setters} testid="report" />
          )}
          <h2>Our own test puzzles</h2>
          <p className="muted">
            Puzzles we set while building and break-testing the app, including one team whose updates try to hijack the setter. Counted separately, never as use.
          </p>
          <ReportTable rows={data.tests} testid="report-tests" />
          <details className="query" data-testid="report-query">
            <summary>Show the query (Netlify Database answered it in {data.query.ms} ms)</summary>
            <pre>{data.query.sql}</pre>
          </details>
        </>
      )}
    </main>
  );
}

function ReportTable({ rows, testid }: { rows: SetterStats[]; testid: string }) {
  return (
    <>
      <p className="report-hint">Swipe the table sideways for more columns.</p>
      <div className="table-wrap">
        <table className="report" data-testid={testid}>
          <thead>
            <tr>
              <th>Setter</th>
              <th>Puzzles set</th>
              <th>Times another setter stepped in</th>
              <th>Answers passing every check</th>
              <th>Median setting time</th>
              <th>Median solve</th>
              <th>Team rating</th>
              <th>Most common miss</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const top = Object.entries(s.fails).sort((a, b) => b[1] - a[1])[0];
              return (
                <tr key={s.key}>
                  <td>
                    <strong>{s.label}</strong>
                    <div className="muted">{s.provider} · {s.model}</div>
                  </td>
                  <td>{s.puzzles}</td>
                  <td>{s.misses}</td>
                  <td>{s.proposed ? `${Math.round((100 * s.passed) / s.proposed)}% (${s.passed} of ${s.proposed})` : "—"}</td>
                  <td>{s.medianMs != null ? `${(s.medianMs / 1000).toFixed(1)} s` : "—"}</td>
                  <td>{s.medianSolveS != null ? fmt(s.medianSolveS) : "—"}</td>
                  <td>{s.stars != null ? `${s.stars}★ (${s.ratings})` : "—"}</td>
                  <td>{top ? `${checkNames[top[0]] ?? top[0]} (${top[1]})` : "none yet"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
