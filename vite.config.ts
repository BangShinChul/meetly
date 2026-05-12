import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri specific config — keep source scanning focused on src/ and ignore the
// Rust side (src-tauri/target/** holds tens of thousands of doc HTML files
// which otherwise trigger EMFILE errors in esbuild's dep-scan).
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: [
        "**/src-tauri/**",
        "**/node_modules/**",
        "**/dist/**",
      ],
    },
  },
  optimizeDeps: {
    // Limit dep-scan to the actual runtime entry points. Test files use vitest
    // and have their own deps (e.g. @testing-library/react) that shouldn't be
    // resolved by the dev server.
    entries: [
      "index.html",
      "src/**/*.{ts,tsx,js,jsx}",
      "!src/**/__tests__/**",
      "!src/**/*.test.{ts,tsx,js,jsx}",
    ],
    exclude: ["@tauri-apps/api"],
  },
  build: {
    target: "esnext",
    minify: "esbuild",
    rollupOptions: {
      output: {
        manualChunks: undefined,
      },
    },
    chunkSizeWarningLimit: 500,
    assetsInlineLimit: 4096,
  },
});
