// PDF.js (Mozilla), which draws the pages of a PDF. It is heavy and only the building's documents need it: it is not in
// the app's bundle but beside it (vite.config.ts), loaded at the first document opened, then kept by the service worker.
import type * as Pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Size } from "./pdf-layout";

declare const __PDFJS_DIR__: string; // vite.config.ts

export type { PDFDocumentProxy };
let loading: Promise<typeof Pdfjs> | null = null;
const base = () => new URL(`${import.meta.env.BASE_URL}${__PDFJS_DIR__}/`, document.baseURI).href;

export function loadPdfjs(): Promise<typeof Pdfjs> {
  loading ??= (import(/* @vite-ignore */ `${base()}pdf.min.mjs`) as Promise<typeof Pdfjs>).then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = `${base()}pdf.worker.min.mjs`;
    return lib;
  }).catch(() => { loading = null; throw new Error("La liseuse n'a pas pu être chargée. Vérifie le réseau, puis rouvre la pièce."); });
  return loading;
}

export type OpenPdf = { doc: PDFDocumentProxy; sizes: Size[]; close: () => void };
export async function openPdf(blob: Blob): Promise<OpenPdf> {
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: `${base()}cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${base()}standard_fonts/`, wasmUrl: `${base()}wasm/`, iccUrl: `${base()}iccs/`, verbosity: 0 });
  const close = () => void task.destroy().catch(() => {});
  try {
    const doc = await task.promise, sizes: Size[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const { width, height } = (await doc.getPage(n)).getViewport({ scale: 1 });
      sizes.push({ width, height });
    }
    return { doc, sizes, close };
  } catch (e) {
    close();
    throw new Error((e as Error).name === "PasswordException" ? "Ce PDF est protégé par un mot de passe : télécharge-le pour l'ouvrir."
      : "Ce PDF ne s'ouvre pas ici : le fichier est peut-être abîmé. Il se télécharge quand même.");
  }
}
