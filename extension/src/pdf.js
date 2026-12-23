import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = new URL(workerUrl, document.baseURI).href;

const pdfResources = new URL("./pdf/", document.baseURI);
const maxFileSize = 10 * 1024 * 1024;

export async function extractPdf(file, onProgress) {
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
    throw new Error("Choose a PDF file.");
  }
  if (!file.size || file.size > maxFileSize) {
    throw new Error("Choose a PDF between 1 byte and 10 MB.");
  }

  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: new URL("cmaps/", pdfResources).href,
    standardFontDataUrl: new URL("standard_fonts/", pdfResources).href,
    isEvalSupported: false,
    useWasm: false,
  });

  try {
    const pdf = await task.promise;
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      onProgress(number, pdf.numPages);
      const page = await pdf.getPage(number);
      try {
        const { items } = await page.getTextContent();
        const text = items
          .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : ""))
          .join("")
          .trim();
        if (text) pages.push(text);
      } finally {
        page.cleanup();
      }
    }
    return { text: pages.join("\n\n"), pageCount: pdf.numPages };
  } catch (error) {
    if (error.name === "PasswordException") {
      throw new Error("This PDF is password-protected. Choose an unlocked copy.");
    }
    throw new Error("This PDF couldn’t be read. Try opening it in Chrome and saving a fresh copy.");
  } finally {
    await task.destroy();
  }
}

export async function renderPdfImages(file, maxPages = 5) {
  if (!file.size || file.size > maxFileSize) {
    throw new Error("Choose a PDF between 1 byte and 10 MB.");
  }
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: new URL("cmaps/", pdfResources).href,
    standardFontDataUrl: new URL("standard_fonts/", pdfResources).href,
    isEvalSupported: false,
    useWasm: false,
  });
  try {
    const pdf = await task.promise;
    const count = Math.min(pdf.numPages, maxPages);
    const images = [];
    for (let number = 1; number <= count; number += 1) {
      const page = await pdf.getPage(number);
      try {
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(1.5, 1100 / Math.max(base.width, base.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        images.push(canvas.toDataURL("image/jpeg", 0.78));
      } finally {
        page.cleanup();
      }
    }
    return { images, pageCount: pdf.numPages, ocrPageCount: count };
  } finally {
    await task.destroy();
  }
}
