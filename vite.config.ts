import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

const API_PORT = Number(process.env.API_PORT || 3001);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
  server: {
    port: Number(process.env.WEB_PORT || 5173),
    proxy: {
      "/api": { target: `http://127.0.0.1:${API_PORT}`, changeOrigin: false },
      // OAuth for the MCP connector: discovery and endpoints are the API's; /oauth/consent is the app's own page
      "/.well-known": { target: `http://127.0.0.1:${API_PORT}`, changeOrigin: false },
      "/oauth": { target: `http://127.0.0.1:${API_PORT}`, changeOrigin: false, bypass: (req) => (req.url?.startsWith("/oauth/consent") ? req.url : undefined) },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
