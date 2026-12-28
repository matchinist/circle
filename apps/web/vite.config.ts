import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    // The browser calls /api on the web origin, so the API needs no CORS setup.
    proxy: { "/api": { target: "http://127.0.0.1:3000", rewrite: (path) => path.replace(/^\/api/, "") } },
  },
});
