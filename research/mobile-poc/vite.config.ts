import { defineConfig } from "vite";

// base "./" so the bundle works from https://localhost/ (Capacitor) and file paths.
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    // keep transformers.js in its own chunk so its load cost is visible
    rollupOptions: { output: { manualChunks: (id) => (id.includes("@huggingface/transformers") || id.includes("onnxruntime") ? "ai" : undefined) } },
  },
  server: { fs: { allow: [".", "../r4-shared-core-poc/packages/core"] } },
});
