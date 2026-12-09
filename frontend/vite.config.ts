import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Use the same origin in the browser; Vite forwards streaming requests to Flask.
const proxy = {
  "/api": { target: "http://127.0.0.1:5000", changeOrigin: true },
};

export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
});
