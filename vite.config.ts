import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { createRequire } from "node:module";
const host = process.env.TAURI_DEV_HOST;

/** pdf.js (the renderer of the PDF Editor) fetches its CMaps, substitute fonts and WASM decoders at run time. They are
 * served under /pdfjs/ while developing and put beside the app when it is built, straight from the package, so nothing
 * has to be copied into the repository. */
function pdfjsAssets(): Plugin {
  const require = createRequire(import.meta.url);
  const path = require("node:path");
  const { readFileSync, readdirSync, statSync } = require("node:fs");
  const root = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const folders = ["cmaps", "standard_fonts", "wasm"];
  const types: Record<string, string> = {
    ".bcmap": "application/octet-stream",
    ".wasm": "application/wasm",
    ".pfb": "application/octet-stream",
    ".ttf": "font/ttf",
    ".json": "application/json",
  };
  /** The file asked for under /pdfjs/, or null when it is outside the package's folders. */
  const fileAt = (url: string): string | null => {
    const parts = url.split("?")[0].replace(/^\/+/, "").split("/");
    const [folder, ...rest] = parts;
    if (!folder || !folders.includes(folder) || rest.some((part) => !part || part === "." || part === "..")) return null;
    const file = path.join(root, folder, ...rest);
    return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
  };
  return {
    name: "pigry:pdfjs-assets",
    configureServer(server) {
      server.middlewares.use("/pdfjs", (request, response, next) => {
        const file = fileAt(request.url ?? "");
        if (!file) {
          next();
          return;
        }
        response.setHeader("Content-Type", types[path.extname(file)] ?? "application/octet-stream");
        response.setHeader("Cache-Control", "max-age=31536000, immutable");
        response.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const folder of folders) {
        for (const name of readdirSync(path.join(root, folder))) {
          const file = path.join(root, folder, name);
          if (statSync(file).isFile()) this.emitFile({ type: "asset", fileName: `pdfjs/${folder}/${name}`, source: readFileSync(file) });
        }
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), pdfjsAssets()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
