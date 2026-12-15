// capture the demo puzzle mid-solve, cropped to the puzzle window, for the judge-facing images
const { chromium } = require("@playwright/test");
const base = process.argv[2] || "http://localhost:4317";
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1180, height: 1000 }, deviceScaleFactor: 2 });
  await p.goto(base + "/", { waitUntil: "networkidle" });
  const clues = p.locator('[data-testid^="clue-"]');
  const n = await clues.count();
  for (const i of [0, 2, n - 2]) {
    await clues.nth(i).click();
    await p.getByRole("button", { name: "Reveal word" }).click();
    await p.waitForTimeout(400);
  }
  await clues.nth(1).click();
  await p.waitForTimeout(1200);
  await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(300);
  const win = p.locator('[data-testid="puzzle"]');
  const box = await win.boundingBox();
  await p.screenshot({ path: "design/shots/result-1440.png", clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 860) }, fullPage: true });
  console.log("ok", n, box);
  await b.close();
})();
