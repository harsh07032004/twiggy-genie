import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The page. API and MCP calls go to the Worker, which `npm run dev` starts next to it on port 8787. */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [react()],
  server: { proxy: { "/api": "http://localhost:8787", "/mcp": "http://localhost:8787" } },
});
