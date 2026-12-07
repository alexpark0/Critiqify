import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { secretGuard } from "./scripts/secretGuard.js";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [secretGuard(), react()],
  build: {
    target: "es2022",
  },
  esbuild: {
    target: "es2022",
  },
  optimizeDeps: {
    esbuildOptions: {
      target: "es2022",
    },
  },
});
