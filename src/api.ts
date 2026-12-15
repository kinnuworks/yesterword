export type Word = {
  answer: string;
  clue: string;
  author: string;
  lineId: number;
  row: number;
  col: number;
  dir: "across" | "down";
  number: number;
};

export type PuzzleData = {
  id: number;
  setter: string;
  model: string;
  setterLabel: string;
  provider: string;
  rows: number;
  cols: number;
  words: Word[];
  proposed: number;
  passed: number;
  latency_ms: number;
  created_at: string;
};

export type LineData = { id: number; author: string; body: string; is_sample: boolean; created_at: string };

export type TeamState = {
  team: { id: number; slug: string; name: string; is_demo: boolean };
  puzzle: PuzzleData | null;
  lines: LineData[];
  fresh: LineData[];
  solves: { name: string; seconds: number; revealed: number; stars: number | null; created_at: string; streak: number }[];
  nextSetter: { key: string; model: string; label: string; provider: string };
  setters: { key: string; label: string; provider: string }[];
  puzzlesLeftToday: number;
};

export type SetterStats = {
  misses: number;
  key: string;
  model: string;
  label: string;
  provider: string;
  puzzles: number;
  proposed: number;
  passed: number;
  medianMs: number | null;
  medianSolveS: number | null;
  stars: number | null;
  ratings: number;
  fails: Record<string, number>;
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({ error: "The server sent something unexpected." }));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  team: (slug: string) => call<TeamState>(`/api/teams/${slug}`),
  createTeam: (name: string) => call<{ slug: string }>(`/api/teams`, { method: "POST", body: JSON.stringify({ name }) }),
  tryWithLine: (from: string, teamName: string, author: string, body: string) =>
    call<{ slug: string; lineId: number }>(`/api/teams`, {
      method: "POST",
      body: JSON.stringify({ name: `${teamName} + ${author}`, fromDemo: from, author, body }),
    }),
  addLine: (slug: string, author: string, body: string) =>
    call<TeamState>(`/api/teams/${slug}/lines`, { method: "POST", body: JSON.stringify({ author, body }) }),
  newPuzzle: (slug: string) => call<TeamState>(`/api/teams/${slug}/puzzles`, { method: "POST" }),
  solve: (id: number, s: { name: string; seconds: number; revealed: number; stars: number | null }) =>
    call<{ ok: true }>(`/api/puzzles/${id}/solves`, { method: "POST", body: JSON.stringify(s) }),
  report: () => call<{ setters: SetterStats[]; tests: SetterStats[]; query: { sql: string; ms: number } }>(`/api/report`),
};
