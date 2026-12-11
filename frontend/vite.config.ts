import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// خروجی کامل استاتیک است؛ هیچ سروری جز Nginx لازم نیست.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // در توسعه، API محلی همان مسیر تولید را دارد.
      "/api": "http://127.0.0.1:3002",
    },
  },
  build: {
    outDir: "dist",
    assetsDir: "assets",
    sourcemap: false,
    target: "es2022",
  },
});
