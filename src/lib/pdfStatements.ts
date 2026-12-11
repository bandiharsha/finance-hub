import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PdfLine, PdfRun } from "./statements";
import { parseFinanceStatement } from "./statements";

/** Read and parse an original text PDF entirely in the browser. PDF bytes are never uploaded. */
export async function readFinanceStatement(file: File) {
  if (!file.name.toLowerCase().endsWith(".pdf") || file.type && file.type !== "application/pdf") {
    throw new Error("Choose a PDF statement.");
  }
  if (file.size > 30 * 1024 * 1024) throw new Error("PDFs must be smaller than 30 MB.");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (typeof window !== "undefined") pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data: bytes, maxImageSize: 0, verbosity: 0 });
  try {
    const pdf = await loadingTask.promise;
    if (pdf.numPages > 200) throw new Error("PDFs must contain no more than 200 pages.");
    const pages: PdfLine[][] = [];
    let extractedChars = 0;
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();
      const runs: Array<PdfRun & { y: number }> = [];
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const x = item.transform[4]; const y = item.transform[5];
        runs.push({ x, y, text: item.str.replace(/\s+/g, " ").trim() });
      }
      runs.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines: PdfLine[] = [];
      for (const run of runs) {
        const existing = lines.find(line => Math.abs(line.y - run.y) <= 2.5);
        if (existing) existing.items.push({ x: run.x, text: run.text });
        else lines.push({ y: run.y, items: [{ x: run.x, text: run.text }], text: "" });
      }
      for (const line of lines) {
        line.items.sort((a, b) => a.x - b.x);
        line.text = line.items.map(item => item.text).join(" ");
        extractedChars += line.text.length;
      }
      if (extractedChars > 5_000_000) throw new Error("This PDF contains too much text to process safely.");
      pages.push(lines);
      page.cleanup();
    }
    if (extractedChars < 100) throw new Error("No selectable text was found. Scanned/image-only PDFs need OCR and are not supported yet.");
    return parseFinanceStatement(pages);
  } catch (error) {
    if (error instanceof Error && /password|encrypted/i.test(error.message)) throw new Error("This PDF is password-protected. Export an unlocked statement and try again.");
    throw error;
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}
