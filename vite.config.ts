import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// The built pages only talk to the Supabase project, the weather service, and for "Je rentre" the bike router and the
// map tiles. The building's documents open in a frame from the device's copy (blob:). Not applied in dev: Vite needs
// inline scripts.
const csp = (): Plugin => ({
  name: "hestia-csp",
  apply: "build",
  transformIndexHtml: (html) => html.replace("<!--csp-->",
    `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org https://image.tmdb.org; font-src 'self'; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.open-meteo.com https://routing.openstreetmap.de; worker-src 'self'; frame-src blob:; object-src 'none'; manifest-src 'self'; base-uri 'self'; form-action 'none'">`),
});

const shortcutIcons = (name: string) => [96, 192].map((n) => ({ src: `icons/shortcut-${name}-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose: "any" }));

export default defineConfig({
  // Relative paths: the same build works at https://<user>.github.io/hestia/ and at a domain's root
  base: "./",
  resolve: { alias: { "@shared": fileURLToPath(new URL("./supabase/functions/_shared", import.meta.url)) } },
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version), __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  plugins: [
    react(),
    csp(),
    VitePWA({
      strategies: "injectManifest", // our own service worker (src/sw.ts): offline copy + push notifications
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: false,
      injectManifest: { globPatterns: ["**/*.{js,css,html,woff2,png,svg,webmanifest}"] },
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
