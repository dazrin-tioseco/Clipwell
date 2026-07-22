import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed dev port and does its own console clearing.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // Rust source is watched by the Tauri CLI, not Vite.
      ignored: ["**/src-tauri/**"],
    },
  },
});
