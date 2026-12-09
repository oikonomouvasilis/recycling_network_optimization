import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Development: the API runs with `rno ui --no-browser` on port 8765.
// Build: written into the Python package and served by `rno ui`.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://127.0.0.1:8765" } },
  build: { outDir: "../src/recycling_network_optimization/api/static", emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
