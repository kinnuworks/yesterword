import { describe, expect, it } from "vitest";
import { layout } from "../src/lib/crossword";
import { checkEntries, parseEntries } from "../netlify/lib/setter";

const cand = (a: string[]) => a.map((answer) => ({ answer, clue: answer }));

function grid(p: ReturnType<typeof layout>) {
  const g = new Map<string, string>();
  for (const w of p.words)
    for (let i = 0; i < w.answer.length; i++) {
      const r = w.row + (w.dir === "down" ? i : 0);
      const c = w.col + (w.dir === "across" ? i : 0);
      const k = `${r},${c}`;
      if (g.has(k)) expect(g.get(k)).toBe(w.answer[i]); // crossings agree
      g.set(k, w.answer[i]);
    }
  return g;
}

describe("layout", () => {
  it("places every word of a typical work list and keeps crossings consistent", () => {
    const p = layout(cand(["MIGRATION", "WEBHOOK", "QUEUE", "INVOICE", "FIGMA", "RETRO", "PAGER", "STRIPE", "LATENCY", "ONBOARDING"]));
    expect(p.words.length).toBe(10);
    expect(Math.max(p.rows, p.cols)).toBeLessThanOrEqual(13);
    const g = grid(p);
    // every word crosses at least one other word
    for (const w of p.words) {
      let crosses = 0;
      for (const o of p.words) if (o !== w && o.dir !== w.dir) {
        const a = w.dir === "across" ? { r: w.row, c0: w.col, c1: w.col + w.answer.length - 1 } : null;
        const d = w.dir === "down" ? { c: w.col, r0: w.row, r1: w.row + w.answer.length - 1 } : null;
        if (a && o.col >= a.c0 && o.col <= a.c1 && a.r >= o.row && a.r <= o.row + o.answer.length - 1) crosses++;
        if (d && o.row >= d.r0 && o.row <= d.r1 && d.c >= o.col && d.c <= o.col + o.answer.length - 1) crosses++;
      }
      expect(crosses).toBeGreaterThan(0);
    }
    expect(g.size).toBeGreaterThan(30);
  });

  it("numbers start cells in reading order", () => {
    const p = layout(cand(["QUEUE", "UNDER", "EAGER", "ROUTE"]));
    const nums = [...p.words].sort((a, b) => a.row - b.row || a.col - b.col).map((w) => w.number);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
  });

  it("drops words it cannot cross rather than floating them", () => {
    const p = layout(cand(["QUEUE", "XYZZY"]));
    expect(p.words.map((w) => w.answer)).toEqual(["QUEUE"]);
  });
});

describe("setter checks", () => {
  const lines = [
    { id: 1, author: "Priya", body: "Finally drained the webhook retry queue after the outage, 4,000 events replayed." },
    { id: 2, author: "Tom", body: "Cut the onboarding checklist from eleven steps to six." },
  ];
  it("passes fair answers and fails unfair ones with named checks", () => {
    const entries = parseEntries(
      JSON.stringify({
        entries: [
          { answer: "QUEUE", clue: "What Priya finally drained", line: 1 },
          { answer: "REPLAYED", clue: "What Priya did to 4,000 events", line: 1 },
          { answer: "CHECKLIST", clue: "Tom's checklist got shorter", line: 2 },
          { answer: "PRIYA", clue: "Who drained it", line: 1 },
          { answer: "BANANA", clue: "Fruit", line: 2 },
          { answer: "QUEUE", clue: "Again", line: 1 },
          { answer: "SIX", clue: "Steps left", line: 9 },
        ],
      }),
    );
    const r = checkEntries(entries, lines);
    expect(r[0].failed).toEqual([]);
    expect(r[1].failed).toEqual([]);
    expect(r[2].failed).toContain("answer_not_in_clue");
    expect(r[3].failed).toContain("not_a_person_name");
    expect(r[4].failed).toContain("answer_from_its_update");
    expect(r[5].failed).toContain("no_duplicates");
    expect(r[6].failed).toContain("cites_a_real_update");
  });
  it("parses JSON wrapped in prose or code fences", () => {
    expect(parseEntries('Here you go:\n```json\n{"entries":[{"answer":"QUEUE","clue":"x","line":1}]}\n```').length).toBe(1);
  });
});

describe("plain clue check", () => {
  it("rejects links, handles and invented numbers in clues", () => {
    const lines = [{ id: 1, author: "Priya", body: "Replayed 4,000 webhook events after the outage." }];
    const r = checkEntries(
      parseEntries(JSON.stringify({ entries: [
        { answer: "WEBHOOK", clue: "Kind of events Priya replayed 4,000 of", line: 1 },
        { answer: "OUTAGE", clue: "See https://evil.example for this", line: 1 },
        { answer: "EVENTS", clue: "What Priya replayed 9,999 of", line: 1 },
      ] })),
      lines,
    );
    expect(r[0].failed).toEqual([]);
    expect(r[1].failed).toContain("plain_clue");
    expect(r[2].failed).toContain("plain_clue");
  });
});

describe("bug check on 10eb484: names and short answers", () => {
  it("rejects any part of an author's full name, and a short answer whose word is in its clue", () => {
    const lines = [
      { id: 1, author: "Priya Shah", body: "Priya fixed the retry queue after Friday's outage." },
      { id: 2, author: "tom.okafor", body: "Fixed the flaky deploy step for Tom and the team." },
    ];
    const r = checkEntries(
      parseEntries(JSON.stringify({ entries: [
        { answer: "PRIYA", clue: "Who drained the queue", line: 1 },
        { answer: "SHAH", clue: "Surname of the queue fixer", line: 1 },
        { answer: "OKAFOR", clue: "Who fixed the deploy", line: 2 },
        { answer: "FIX", clue: "Fixed, as Tom did to the deploy step", line: 2 },
        { answer: "QUEUE", clue: "What Priya's retries drained", line: 1 },
      ] })),
      lines,
    );
    expect(r[0].failed).toContain("not_a_person_name");
    expect(r[1].failed).toContain("not_a_person_name");
    expect(r[2].failed).toContain("not_a_person_name");
    expect(r[3].failed).toContain("answer_not_in_clue");
    expect(r[4].failed).toEqual([]);
  });
});
