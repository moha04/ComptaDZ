import * as XLSX from "xlsx";
import mammoth from "mammoth";
import { ParsedDocumentOutput } from "./interfaces";

function htmlTablesToMarkdown(html: string): { markdown: string; tablesDetected: number } {
  let tablesDetected = 0;
  let md = html;

  md = md.replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_match, tableInner) => {
    tablesDetected += 1;
    const rows: string[][] = [];
    const rowMatches = tableInner.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
    for (const rowHtml of rowMatches) {
      const cells: string[] = [];
      const cellMatches = rowHtml.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || [];
      for (const cellHtml of cellMatches) {
        const clean = cellHtml
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        cells.push(clean);
      }
      if (cells.length > 0) rows.push(cells);
    }
    if (rows.length === 0) return "";
    const colCount = Math.max(...rows.map((r) => r.length));
    const padded = rows.map((r) => {
      const copy = [...r];
      while (copy.length < colCount) copy.push("");
      return `| ${copy.join(" | ")} |`;
    });
    const separator = `| ${Array(colCount).fill("---").join(" | ")} |`;
    if (padded.length > 1) {
      padded.splice(1, 0, separator);
    } else {
      padded.push(separator);
    }
    return `\n\n${padded.join("\n")}\n\n`;
  });

  md = md
    .replace(
      /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_m, lvl, txt) => `\n${"#".repeat(Number(lvl))} ${txt.replace(/<[^>]+>/g, "").trim()}\n`
    )
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, txt) => `- ${txt.replace(/<[^>]+>/g, "").trim()}\n`)
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_m, txt) => `${txt.replace(/<[^>]+>/g, "").trim()}\n\n`)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { markdown: md, tablesDetected };
}

async function extractExcelOrCsvStructured(
  buffer: Buffer,
  fileName: string
): Promise<ParsedDocumentOutput> {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheetSections: string[] = [];
  let tablesDetected = 0;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: "" });
    const nonEmptyRows = rows.filter((r) => r.some((cell) => String(cell).trim() !== ""));
    if (nonEmptyRows.length === 0) continue;
    tablesDetected += 1;

    const maxCols = Math.max(...nonEmptyRows.map((r) => r.length));
    const mdRows = nonEmptyRows.slice(0, 400).map((r) => {
      const padded = Array.from({ length: maxCols }, (_, idx) =>
        String(r[idx] ?? "")
          .replace(/\|/g, "/")
          .replace(/\s+/g, " ")
          .trim()
      );
      return `| ${padded.join(" | ")} |`;
    });
    if (mdRows.length > 0) {
      mdRows.splice(1, 0, `| ${Array(maxCols).fill("---").join(" | ")} |`);
    }
    sheetSections.push(`### Feuille: ${sheetName}\n\n${mdRows.join("\n")}`);
  }

  const markdown = sheetSections.join("\n\n").trim();
  return {
    fileName,
    format: "excel",
    markdown,
    pages: workbook.SheetNames.length,
    tablesDetected,
    charCount: markdown.length,
    needsVisionOCR: false,
  };
}

async function extractWordStructured(
  buffer: Buffer,
  fileName: string
): Promise<ParsedDocumentOutput> {
  const htmlResult = await mammoth.convertToHtml({ buffer });
  const { markdown, tablesDetected } = htmlTablesToMarkdown(htmlResult.value || "");
  const fallbackRaw = markdown || (await mammoth.extractRawText({ buffer })).value.trim();

  return {
    fileName,
    format: "word",
    markdown: fallbackRaw,
    pages: 1,
    tablesDetected,
    charCount: fallbackRaw.length,
    needsVisionOCR: false,
  };
}

async function extractPdfStructured(
  buffer: Buffer,
  fileName: string = "document.pdf"
): Promise<ParsedDocumentOutput> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableWorker: true,
  } as any);
  const doc = await loadingTask.promise;
  const pageCount = doc.numPages;
  const pageChunks: string[] = [];
  let tablesDetected = 0;
  let minPagePlainLen = Infinity;

  for (let p = 1; p <= pageCount; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();

    const rawItems: Array<{ x: number; y: number; width: number; text: string }> = [];
    for (const item of content.items as any[]) {
      const str = (item.str || "").trim();
      if (!str) continue;
      rawItems.push({
        x: Number(item.transform?.[4] ?? 0),
        y: Number(item.transform?.[5] ?? 0),
        width: Number(item.width ?? 0),
        text: str,
      });
    }

    // Sort top-to-bottom, cluster within 2.5pt Y tolerance so small-font statement lines never merge
    rawItems.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: Array<{ y: number; items: typeof rawItems }> = [];
    for (const item of rawItems) {
      const lastRow = rows[rows.length - 1];
      if (lastRow && Math.abs(lastRow.y - item.y) <= 2.5) {
        lastRow.items.push(item);
      } else {
        rows.push({ y: item.y, items: [item] });
      }
    }

    const lines: string[] = [];
    let multiColumnRows = 0;

    for (const row of rows) {
      const sorted = row.items.sort((a, b) => a.x - b.x);
      const cols: string[] = [];
      let currentCol = "";
      let prevRight = -Infinity;

      for (const it of sorted) {
        if (currentCol === "") {
          currentCol = it.text;
        } else if (it.x - prevRight > 12) {
          cols.push(currentCol.trim());
          currentCol = it.text;
        } else {
          currentCol += ` ${it.text}`;
        }
        prevRight = it.x + Math.max(it.width, it.text.length * 4);
      }
      if (currentCol.trim()) cols.push(currentCol.trim());

      if (cols.length >= 3) {
        multiColumnRows++;
        lines.push(`| ${cols.map((c) => c.replace(/\|/g, "/")).join(" | ")} |`);
      } else {
        lines.push(cols.join("  "));
      }
    }

    if (multiColumnRows >= 2) tablesDetected += 1;
    const pageText = lines.join("\n");
    const pagePlainLen = pageText.replace(/\s+/g, "").length;
    if (pagePlainLen < minPagePlainLen) minPagePlainLen = pagePlainLen;
    pageChunks.push(`### Page ${p}\n\n${pageText}`);
  }

  const markdown = pageChunks.join("\n\n---\n\n").trim();
  const plainLen = markdown.replace(/### Page \d+/g, "").replace(/\s+/g, "").length;
  return {
    fileName,
    format: "pdf",
    markdown,
    pages: pageCount,
    tablesDetected,
    charCount: markdown.length,
    needsVisionOCR: plainLen < 120 || (pageCount > 0 && minPagePlainLen < 40),
  };
}

export async function parseDocumentBuffer(
  buffer: Buffer,
  fileName: string = "",
  mimeType: string = ""
): Promise<ParsedDocumentOutput> {
  const lowerName = fileName.toLowerCase();

  if (
    lowerName.endsWith(".xlsx") ||
    lowerName.endsWith(".xls") ||
    lowerName.endsWith(".csv") ||
    mimeType.includes("spreadsheet") ||
    mimeType.includes("excel")
  ) {
    return extractExcelOrCsvStructured(buffer, fileName);
  }

  if (
    lowerName.endsWith(".docx") ||
    mimeType.includes("wordprocessingml") ||
    mimeType.includes("msword")
  ) {
    return extractWordStructured(buffer, fileName);
  }

  if (lowerName.endsWith(".pdf") || mimeType === "application/pdf") {
    return extractPdfStructured(buffer, fileName);
  }

  if (mimeType.startsWith("image/") || /\.(png|jpe?g|webp|bmp|tiff?)$/.test(lowerName)) {
    return {
      fileName,
      format: "image",
      markdown: "",
      pages: 1,
      tablesDetected: 0,
      charCount: 0,
      needsVisionOCR: true,
    };
  }

  throw new Error("Unsupported document format for structural parser.");
}
