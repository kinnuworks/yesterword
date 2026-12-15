import { expect, test } from "@playwright/test";

test("first screen is a playable puzzle; solving a word opens the update behind it", async ({ page, request }) => {
  const state = await (await request.get("/api/teams/demo")).json();
  await page.goto("/");
  await expect(page.getByTestId("puzzle")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/via Netlify AI Gateway/)).toBeVisible();
  const p = state.puzzle;
  expect(p.words.length).toBeGreaterThanOrEqual(6);
  const w = p.words.find((x: { dir: string }) => x.dir === "across");
  await page.getByTestId(`cell-${w.row}-${w.col}`).click();
  await page.keyboard.type(w.answer.toLowerCase());
  const line = state.lines.find((l: { id: number }) => l.id === w.lineId);
  await expect(page.getByTestId("unfold")).toContainText(line.body);
  await expect(page.getByTestId(`clue-${w.number}-across`)).toHaveClass(/is-solved/);
});

test("setter report card lists all three providers from the database", async ({ page }) => {
  await page.goto("/setters");
  const table = page.getByTestId("report-tests");
  await expect(table).toBeVisible();
  for (const name of ["Anthropic", "OpenAI", "Google"]) await expect(table).toContainText(name);
});

test("API refuses bad input with a clear message", async ({ request }) => {
  const r = await request.post("/api/teams/demo/lines", { data: { author: "x", body: "short" } });
  expect(r.status()).toBe(400);
  expect((await r.json()).error).toMatch(/Say a little more/);
  const nf = await request.get("/api/teams/does-not-exist-zz");
  expect(nf.status()).toBe(404);
});

test("finishing the puzzle shows the time and the rate-the-setter form", async ({ page, request }) => {
  const state = await (await request.get("/api/teams/demo")).json();
  await page.goto("/");
  await expect(page.getByTestId("puzzle")).toBeVisible({ timeout: 60_000 });
  for (const w of state.puzzle.words) {
    await page.getByTestId(`clue-${w.number}-${w.dir}`).click();
    await page.getByRole("button", { name: "Reveal word" }).click();
  }
  const finish = page.getByTestId("finish");
  await expect(finish).toContainText(/Solved in \d+:\d\d/);
  await expect(finish.getByRole("button", { name: "Post my time" })).toBeVisible();
  await expect(page.getByTestId("share")).toContainText(/Solved in \d+:\d\d, \d+ of \d+ revealed/);
  await expect(page.getByTestId("share")).toContainText("via Netlify AI Gateway");
  await expect(page.getByTestId("unfold")).toContainText(`${state.puzzle.words.length} of ${state.puzzle.words.length} solved`);
});

test("report card shows the query Netlify Database ran, with its time", async ({ page }) => {
  await page.goto("/setters");
  const q = page.getByTestId("report-query");
  await expect(q).toContainText(/answered it in \d+ ms/);
  await q.locator("summary").click();
  await expect(q.locator("pre")).toContainText("FROM puzzles p WHERE p.is_test = $1 GROUP BY p.setter");
});

test("every time on a team board carries a streak", async ({ request }) => {
  const st = await (await request.get("/api/teams/demo")).json();
  for (const s of st.solves) expect(Number.isInteger(s.streak) && s.streak >= 1).toBe(true);
});

test("retyping over wrong letters overwrites cell by cell; backspace on an empty cell deletes the one before", async ({ page, request }) => {
  const state = await (await request.get("/api/teams/demo")).json();
  const w = state.puzzle.words.find((x: { dir: string; answer: string }) => x.dir === "across" && x.answer.length >= 5);
  const cell = (i: number) => page.getByTestId(`cell-${w.row}-${w.col + i}`);
  await page.goto("/");
  await expect(page.getByTestId("puzzle")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId(`clue-${w.number}-across`).click();
  await page.keyboard.type("xx");
  await cell(0).click();
  await page.keyboard.type(w.answer.toLowerCase());
  for (let i = 0; i < w.answer.length; i++) await expect(cell(i)).toContainText(w.answer[i]);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("puzzle")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId(`clue-${w.number}-across`).click();
  await page.keyboard.type("abc");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
  for (let i = 0; i < 3; i++) await expect(cell(i)).not.toContainText(/[A-Z]/);
});

test("the first screen names all three AI setters and who sets next", async ({ page }) => {
  await page.goto("/");
  const r = page.getByTestId("rotation");
  await expect(r).toContainText("Claude Haiku 5.5");
  await expect(r).toContainText("GPT-6.1 Sol");
  await expect(r).toContainText("Gemini 3.8 Flash");
  await expect(r).toContainText(/Next up: \S/);
});
