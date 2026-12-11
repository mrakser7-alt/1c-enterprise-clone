import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => ({
  envDir: "..",
  plugins: [react()],
  base: mode === "pages" ? "/1c-enterprise-clone/" : "/",
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-charts": ["recharts"],
          "vendor-icons": ["lucide-react"]
        }
      }
    }
  },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:4000" }
  }
}));
