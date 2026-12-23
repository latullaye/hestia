import { execFileSync } from "node:child_process";
import { createReadStream, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// The built pages only talk to the Supabase project, the weather service, and for "Je rentre" the bike router and the
// map tiles. No frame: the building's documents are drawn by the app. Not applied in dev: Vite needs
// inline scripts.
const csp = (): Plugin => ({
  name: "hestia-csp",
  apply: "build",
  transformIndexHtml: (html) => html.replace("<!--csp-->",
    `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org https://image.tmdb.org; font-src 'self'; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.open-meteo.com https://routing.openstreetmap.de; worker-src 'self'; frame-src 'none'; object-src 'none'; manifest-src 'self'; base-uri 'self'; form-action 'none'">`),
});

// PDF.js, which draws the building's documents (src/lib/pdf.ts): copied beside the app, in a folder named after its
// version, rather than bundled: only who opens a document loads it, and the service worker can keep it (src/sw.ts). The
// "legacy" build, for browsers a few years old. Its scripting engine (quickjs) is left out: a PDF runs no code here.
const pdfjsRoot = fileURLToPath(new URL("./node_modules/pdfjs-dist/", import.meta.url));
const pdfjsDir = `pdfjs-${(JSON.parse(readFileSync(`${pdfjsRoot}package.json`, "utf8")) as { version: string }).version}`;
const pdfjsFiles = new Map([
  ...["pdf.min.mjs", "pdf.worker.min.mjs"].map((f) => [f, `${pdfjsRoot}legacy/build/${f}`] as const),
  ...["cmaps", "standard_fonts", "wasm", "iccs"].flatMap((d) => readdirSync(pdfjsRoot + d).filter((f) => !/quickjs/i.test(f)).map((f) => [`${d}/${f}`, `${pdfjsRoot}${d}/${f}`] as const)),
  ["LICENSE", `${pdfjsRoot}LICENSE`] as const,
]);
const pdfjs = (): Plugin => ({
  name: "hestia-pdfjs",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const file = pdfjsFiles.get(req.url?.split("?")[0].split(`/${pdfjsDir}/`)[1] ?? "");
      if (!file) return next();
      res.setHeader("content-type", /\.m?js$/.test(file) ? "text/javascript" : file.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
      createReadStream(file).pipe(res);
    });
  },
  generateBundle() { for (const [name, file] of pdfjsFiles) this.emitFile({ type: "asset", fileName: `${pdfjsDir}/${name}`, source: readFileSync(file) }); },
});

// "1.80": the major number is chosen by hand (package.json), the second counts the changes merged into main, so nobody
// bumps it and two branches never collide on it. It needs the whole history: a shallow clone (CI) or no git at all shows
// the major number alone rather than a wrong count.
const appVersion = () => {
  const major = (JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string }).version.split(".")[0];
  const git = (...args: string[]) => execFileSync("git", args, { cwd: fileURLToPath(new URL(".", import.meta.url)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return git("rev-parse", "--is-shallow-repository") === "false" ? `${major}.${git("rev-list", "--count", "--first-parent", "HEAD")}` : major;
  } catch { return major; }
};

const shortcutIcons = (name: string) => [96, 192].map((n) => ({ src: `icons/shortcut-${name}-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose: "any" }));

export default defineConfig({
  // Relative paths: the same build works at https://<user>.github.io/hestia/ and at a domain's root
  base: "./",
  resolve: { alias: { "@shared": fileURLToPath(new URL("./supabase/functions/_shared", import.meta.url)) } },
  define: { __PDFJS_DIR__: JSON.stringify(pdfjsDir), __APP_VERSION__: JSON.stringify(appVersion()), __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  plugins: [
    react(),
    csp(),
    pdfjs(),
    VitePWA({
      strategies: "injectManifest", // our own service worker (src/sw.ts): offline copy + push notifications
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: false,
      injectManifest: { globPatterns: ["**/*.{js,css,html,woff2,png,svg,webmanifest}"], globIgnores: ["pdfjs-*/**"] },
      manifest: {
        name: "Hestia",
        short_name: "Hestia",
        description: "La maison en un coup d'œil : calendrier, repas, courses, tâches.",
        lang: "fr-CA",
        start_url: "./",
        scope: "./",
        display: "standalone",
        orientation: "any",
        background_color: "#eef3f1",
        theme_color: "#1f6f78",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        // Their own icons, square and opaque with their type said: Android draws them in the long-press menu
        shortcuts: [
          { name: "Je rentre", short_name: "Je rentre", description: "Prévenir que je rentre et à quelle heure", url: "./#/leaving", icons: shortcutIcons("leaving") },
          { name: "Courses", short_name: "Courses", description: "La liste de courses", url: "./#/shopping", icons: shortcutIcons("shopping") },
          { name: "Tâches", short_name: "Tâches", description: "Les tâches du jour", url: "./#/chores", icons: shortcutIcons("chores") },
          { name: "Kiosque", short_name: "Kiosque", description: "La vue de la cuisine", url: "./#/kiosk", icons: shortcutIcons("kiosk") },
        ],
      },
    }),
  ],
  test: { include: ["tests/**/*.test.ts"] },
});
