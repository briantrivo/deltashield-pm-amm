import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      buffer: "buffer/",
    },
  },
  define: {
    global: "globalThis",
  },
  build: {
    outDir: "docs",
    emptyOutDir: true,
    target: "es2020",
  },
});
