import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // unit tests only; the browser tests in e2e/ run under Playwright
  test: { include: ['tests/**/*.test.ts'] },
})
