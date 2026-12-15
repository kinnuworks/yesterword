import { useEffect, useMemo, useRef, useState } from "react";
import type { Word } from "./api";

type Dir = "across" | "down";
const k = (r: number, c: number) => `${r},${c}`;

export type Progress = { solved: Set<number>; revealed: Set<number>; complete: boolean };

function cellsOf(w: Word) {
  return Array.from(w.answer, (_, i) => (w.dir === "across" ? [w.row, w.col + i] : [w.row + i, w.col]) as [number, number]);
}

export function Crossword({
  rows,
  cols,
  words,
  storageKey,
  onProgress,
  highlightLineIds,
}: {
  rows: number;
  cols: number;
  words: Word[];
  storageKey: string;
  onProgress: (p: Progress) => void;
  highlightLineIds?: Set<number>;
}) {
  const solution = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of words) cellsOf(w).forEach(([r, c], i) => m.set(k(r, c), w.answer[i]));
    return m;
  }, [words]);
  const numbers = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of words) m.set(k(w.row, w.col), w.number);
    return m;
  }, [words]);

  const [letters, setLetters] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) ?? "{}").letters ?? {};
    } catch {
      return {};
    }
  });
  const [revealed, setRevealed] = useState<Set<number>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(storageKey) ?? "{}").revealed ?? []);
    } catch {
      return new Set();
    }
  });
  const first = words.find((w) => w.dir === "across") ?? words[0];
  const [active, setActive] = useState<[number, number]>([first.row, first.col]);
  const [dir, setDir] = useState<Dir>(first.dir);
  const [checked, setChecked] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // on phones the clue bar scrolls away while you type low in the grid; a copy then floats at the top
  const barRef = useRef<HTMLDivElement>(null);
  const [barGone, setBarGone] = useState(false);

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify({ letters, revealed: [...revealed] }));
  }, [letters, revealed, storageKey]);

  const wordsAt = (r: number, c: number) => words.filter((w) => cellsOf(w).some(([a, b]) => a === r && b === c));
  const currentWord = useMemo(() => {
    const here = wordsAt(active[0], active[1]);
    return here.find((w) => w.dir === dir) ?? here[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, dir, words]);
  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setBarGone(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [currentWord ? 1 : 0]);

  const solved = useMemo(() => {
    const s = new Set<number>();
    words.forEach((w, i) => {
      if (cellsOf(w).every(([r, c]) => letters[k(r, c)] === solution.get(k(r, c)))) s.add(i);
    });
    return s;
  }, [letters, words, solution]);

  useEffect(() => {
    onProgress({ solved, revealed, complete: solved.size === words.length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solved, revealed]);

  function select(r: number, c: number) {
    if (!solution.has(k(r, c))) return;
    if (r === active[0] && c === active[1]) {
      const other: Dir = dir === "across" ? "down" : "across";
      if (wordsAt(r, c).some((w) => w.dir === other)) setDir(other);
    } else {
      setActive([r, c]);
      const here = wordsAt(r, c);
      if (!here.some((w) => w.dir === dir)) setDir(here[0].dir);
    }
    inputRef.current?.focus({ preventScroll: true });
  }

  function selectWord(w: Word) {
    const empty = cellsOf(w).find(([r, c]) => !letters[k(r, c)]) ?? [w.row, w.col];
    setActive(empty as [number, number]);
    setDir(w.dir);
    inputRef.current?.focus({ preventScroll: true });
  }

  function nextWord(delta: number) {
    const ordered = [...words].sort((a, b) => (a.dir === b.dir ? a.number - b.number : a.dir === "across" ? -1 : 1));
    const i = ordered.indexOf(currentWord);
    const w = ordered[(i + delta + ordered.length) % ordered.length];
    selectWord(w);
  }

  function type(ch: string) {
    const key = k(active[0], active[1]);
    const overwrite = !!letters[key];
    setChecked(false);
    setLetters((l) => ({ ...l, [key]: ch }));
    if (!currentWord) return;
    const cs = cellsOf(currentWord);
    const i = cs.findIndex(([r, c]) => r === active[0] && c === active[1]);
    // retyping over letters moves cell by cell; filling a gap skips ahead to the next empty cell
    if (overwrite) {
      if (i + 1 < cs.length) setActive(cs[i + 1]);
      return;
    }
    for (let j = i + 1; j < cs.length; j++) {
      if (!letters[k(cs[j][0], cs[j][1])]) {
        setActive(cs[j]);
        return;
      }
    }
    if (i + 1 < cs.length) setActive(cs[i + 1]);
  }

  function onKey(e: React.KeyboardEvent) {
    const key = e.key;
    if (/^[a-zA-Z]$/.test(key)) {
      e.preventDefault();
      type(key.toUpperCase());
    } else if (key === "Backspace") {
      e.preventDefault();
      const kk = k(active[0], active[1]);
      setChecked(false);
      if (letters[kk]) {
        setLetters((l) => ({ ...l, [kk]: "" }));
      } else if (currentWord) {
        // on an empty cell, go back one and clear it
        const cs = cellsOf(currentWord);
        const i = cs.findIndex(([r, c]) => r === active[0] && c === active[1]);
        if (i > 0) {
          const prev = cs[i - 1];
          setActive(prev);
          setLetters((l) => ({ ...l, [k(prev[0], prev[1])]: "" }));
        }
      }
    } else if (key === "ArrowRight" || key === "ArrowLeft" || key === "ArrowUp" || key === "ArrowDown") {
      e.preventDefault();
      const want: Dir = key === "ArrowRight" || key === "ArrowLeft" ? "across" : "down";
      const d = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
      if (dir !== want && wordsAt(active[0], active[1]).some((w) => w.dir === want)) {
        setDir(want);
        return;
      }
      let [r, c] = active;
      for (let n = 0; n < Math.max(rows, cols); n++) {
        if (want === "across") c += d;
        else r += d;
        if (r < 0 || c < 0 || r >= rows || c >= cols) break;
        if (solution.has(k(r, c))) {
          setActive([r, c]);
          if (!wordsAt(r, c).some((w) => w.dir === dir)) setDir(want);
          break;
        }
      }
    } else if (key === "Tab" || key === "Enter") {
      e.preventDefault();
      nextWord(e.shiftKey ? -1 : 1);
    } else if (key === " ") {
      e.preventDefault();
      const other: Dir = dir === "across" ? "down" : "across";
      if (wordsAt(active[0], active[1]).some((w) => w.dir === other)) setDir(other);
    }
  }

  function reveal(w: Word) {
    const idx = words.indexOf(w);
    setLetters((l) => {
      const n = { ...l };
      cellsOf(w).forEach(([r, c], i) => (n[k(r, c)] = w.answer[i]));
      return n;
    });
    setRevealed((s) => new Set(s).add(idx));
  }

  const activeCells = new Set(currentWord ? cellsOf(currentWord).map(([r, c]) => k(r, c)) : []);
  const solvedCells = new Set<string>();
  words.forEach((w, i) => solved.has(i) && cellsOf(w).forEach(([r, c]) => solvedCells.add(k(r, c))));
  const mineCells = new Set<string>();
  words.forEach((w) => highlightLineIds?.has(w.lineId) && cellsOf(w).forEach(([r, c]) => mineCells.add(k(r, c))));

  const clueList = (d: Dir) =>
    words
      .filter((w) => w.dir === d)
      .sort((a, b) => a.number - b.number)
      .map((w) => {
        const i = words.indexOf(w);
        const isSolved = solved.has(i);
        return (
          <li
            key={d + w.number}
            className={`clue ${currentWord === w ? "is-active" : ""} ${isSolved ? "is-solved" : ""} ${highlightLineIds?.has(w.lineId) ? "is-mine" : ""}`}
            onClick={() => selectWord(w)}
            data-testid={`clue-${w.number}-${d}`}
          >
            <span className="clue-num">{w.number}</span>
            <span className="clue-text">{w.clue}</span>
          </li>
        );
      });

  return (
    <div className="xw" onKeyDown={onKey}>
      <input
        ref={inputRef}
        className="xw-input"
        aria-label="Crossword input"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        value=""
        onChange={(e) => {
          const ch = e.target.value.slice(-1);
          if (/^[a-zA-Z]$/.test(ch)) type(ch.toUpperCase());
        }}
      />
      <div className="xw-board">
        {currentWord && (
          <>
            <div className="xw-current" aria-live="polite" ref={barRef}>
              <strong>
                {currentWord.number} {currentWord.dir}
              </strong>{" "}
              {currentWord.clue}
            </div>
            {barGone && (
              <div className="xw-float" aria-hidden="true">
                <strong>
                  {currentWord.number} {currentWord.dir}
                </strong>{" "}
                {currentWord.clue}
              </div>
            )}
          </>
        )}
        <div
          className="xw-grid"
          style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, aspectRatio: `${cols} / ${rows}` }}
          role="grid"
          data-testid="grid"
        >
          {Array.from({ length: rows * cols }, (_, n) => {
            const r = Math.floor(n / cols);
            const c = n % cols;
            const kk = k(r, c);
            if (!solution.has(kk)) return <div key={kk} className="cell is-block" />;
            const letter = letters[kk] ?? "";
            const wrong = checked && letter && letter !== solution.get(kk);
            return (
              <div
                key={kk}
                role="gridcell"
                data-testid={`cell-${r}-${c}`}
                className={[
                  "cell",
                  activeCells.has(kk) ? "in-word" : "",
                  active[0] === r && active[1] === c ? "is-active" : "",
                  solvedCells.has(kk) ? "is-solved" : "",
                  mineCells.has(kk) ? "is-mine" : "",
                  wrong ? "is-wrong" : "",
                ].join(" ")}
                onClick={() => select(r, c)}
              >
                {numbers.has(kk) && <span className="cell-num">{numbers.get(kk)}</span>}
                <span className="cell-letter">{letter}</span>
              </div>
            );
          })}
        </div>
        <div className="xw-tools">
          <button type="button" onClick={() => setChecked(true)}>
            Check
          </button>
          <button type="button" onClick={() => currentWord && reveal(currentWord)} disabled={!currentWord}>
            Reveal word
          </button>
        </div>
      </div>
      <div className="xw-clues">
        <div>
          <h3>Across</h3>
          <ol>{clueList("across")}</ol>
        </div>
        <div>
          <h3>Down</h3>
          <ol>{clueList("down")}</ol>
        </div>
      </div>
    </div>
  );
}
