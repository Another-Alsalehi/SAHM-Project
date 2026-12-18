import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  // In development the dashboard talks to the API through this proxy, so no CORS and no base URL needed.
  server: {
    port: 5173,
    // Cloudflare quick tunnels (Expo Go / phone testing) send a trycloudflare.com Host.
    allowedHosts: [".trycloudflare.com"],
    proxy: { "/api": process.env.API_PROXY_TARGET ?? "http://localhost:3001" },
  },
  preview: { port: 5173, proxy: { "/api": process.env.API_PROXY_TARGET ?? "http://localhost:3001" } },
});
