import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const env = loadEnv(mode, rootDir, "");
  const target = `http://127.0.0.1:${process.env.PORT ?? env.PORT ?? "4000"}`;
  return {
    plugins: [react()],
    server: {
      port: 5173,
      allowedHosts: ["samael"],
      proxy: {
        "/api": { target, changeOrigin: true },
        "/uploads": { target, changeOrigin: true },
        "/demo": { target, changeOrigin: true }
      }
    }
  };
});
