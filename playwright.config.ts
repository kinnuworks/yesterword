import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  outputDir: ".kit/e2e-results",
  use: { baseURL: process.env.BASE_URL ?? "https://dev1--yesterword.netlify.app", video: "on", viewport: { width: 1280, height: 900 } },
  reporter: "line",
});
