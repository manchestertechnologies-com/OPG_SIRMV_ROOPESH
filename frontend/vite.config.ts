import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Locally the Django API runs on :8000 and Vite forwards /api and /media to it.
// In the ERP, VITE_API_URL points the frontend at the Render API instead.
// Only the development server reads these (the e2e test runs its own servers on other ports).
declare const process: { env: Record<string, string | undefined> };
const apiTarget = process.env.QPAPER_API_TARGET ?? "http://127.0.0.1:8000";
const port = Number(process.env.QPAPER_WEB_PORT ?? 5173);

export default defineConfig({
  plugins: [react()],
  server: {
    port,
    strictPort: true,
    proxy: { "/api": apiTarget, "/media": apiTarget },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
