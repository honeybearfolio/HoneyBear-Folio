import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import fs from "fs";
import child_process from "child_process";
import path from "path";

const host = process.env.TAURI_DEV_HOST;

// Read package version and compute the current commit (short) if available
const pkg = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"),
) as { version: string };
let commit: string | null =
  process.env.GITHUB_SHA || process.env.APP_COMMIT || null;
if (!commit) {
  try {
    commit = child_process
      .execSync("git rev-parse --short HEAD")
      .toString()
      .trim();
  } catch {
    commit = null;
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],

  // Build-time constants available to the client (version and commit)
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(commit),
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    ...(host
      ? {
          ws: {
            protocol: "ws",
            host,
            port: 1421,
          },
        }
      : {}),
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "react-vendor",
              test: /node_modules\/(react|react-dom|scheduler)\//,
              priority: 30,
            },
            {
              name: "chart-vendor",
              test: /node_modules\/(chart\.js|chartjs-chart-sankey|react-chartjs-2|@kurkle\/color)\//,
              priority: 25,
            },
            {
              name: "ui-vendor",
              test: /node_modules\/(lucide-react|react-datepicker|date-fns|@floating-ui)\//,
              priority: 20,
            },
            {
              name: "markdown-vendor",
              test: /node_modules\/(react-markdown|remark-|rehype-|micromark|mdast-|hast-|unist-|vfile|unified|property-information|decode-named-character-reference|markdown-table|style-to-|inline-style-parser)\//,
              priority: 20,
            },
            {
              name: "i18n-vendor",
              test: /node_modules\/(i18next|react-i18next)\//,
              priority: 20,
            },
            {
              name: "vendor",
              test: /node_modules\//,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    css: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.css",
        "src/i18n/*.json",
        "src/main.tsx",
        "src/vite-env.d.ts",
        "src/test/**",
      ],
      thresholds: {
        lines: 80,
      },
    },
  },
});
