import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// design review only: serve the production build and read the live API
export default defineConfig({
  plugins: [react()],
  preview: {
    port: 4317,
    proxy: { "/api": { target: "https://design--yesterword.netlify.app", changeOrigin: true } },
  },
});
