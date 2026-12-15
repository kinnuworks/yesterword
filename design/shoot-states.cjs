// design review: screenshot every screen and state of the local preview at desktop and phone
const { chromium } = require("@playwright/test");
const base = process.argv[2] || "http://localhost:4317";
const out = process.argv[3] || "design/shots";
const label = process.argv[4] || "after";
const shots = [["/", "home"], ["/t/netlify-week", "week"], ["/?state=setting", "setting"], ["/?state=nopuzzle", "nopuzzle"], ["/?state=error", "error"], ["/?state=loading", "loading"], ["/setters", "setters"], ["/new", "new"]];
(async () => {
  const b = await chromium.launch();
  for (const [u, n] of shots)
    for (const [w, h, s] of [[1440, 900, "1440"], [375, 812, "375"]]) {
      const p = await b.newPage({ viewport: { width: w, height: h } });
      await p.goto(base + u, { waitUntil: "networkidle" });
      await p.waitForTimeout(800);
      await p.screenshot({ path: `${out}/${label}-${n}-${s}.png` });
      if (w === 1440) await p.screenshot({ path: `${out}/${label}-${n}-${s}-full.png`, fullPage: true });
      await p.close();
    }
  await b.close();
})();
