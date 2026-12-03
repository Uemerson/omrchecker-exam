import { defineConfig } from "vite";

export default defineConfig({
  build: {
    target: "esnext",
    chunkSizeWarningLimit: 30000,
  },
  server: {
    fs: { allow: [".."] },
  },
});
