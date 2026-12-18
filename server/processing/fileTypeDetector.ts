type AllowedVaultKind = "pdf" | "png" | "jpeg" | "webp" | "xlsx" | "docx";

interface DetectedVaultFileType {
  kind: AllowedVaultKind;
  mimeType: string;
  extension: string;
  isOffice: boolean;
}

const PDF_MAGIC = Buffer.from("%PDF-", "ascii");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ZIP_LOCAL_MAGIC = 0x04034b50;
const ZIP_CD_MAGIC = 0x02014b50;
const ZIP_EOCD_MAGIC = 0x06054b50;

function isPdfBuffer(buffer: Buffer): boolean {
  if (buffer.length < 8) return false;
  let offset = 0;
  // Optional UTF-8 BOM
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    offset = 3;
  }
  // Skip minimal leading ASCII whitespace only (prevent HTML/SVG polyglots hiding %PDF- later)
  const maxLeading = Math.min(buffer.length, 32);
  while (offset < maxLeading) {
    const b = buffer[offset];
    if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) {
      offset++;
    } else {
      break;
    }
  }
  if (offset + PDF_MAGIC.length > buffer.length) return false;
  return buffer.subarray(offset, offset + PDF_MAGIC.length).equals(PDF_MAGIC);
}

function isPngBuffer(buffer: Buffer): boolean {
  return buffer.length >= PNG_MAGIC.length && buffer.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);
}

function isJpegBuffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  );
}

function isWebpBuffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

function extractZipEntryNamesFromCentralDirectory(buffer: Buffer): string[] {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== ZIP_LOCAL_MAGIC) {
    return [];
  }

  // Locate End of Central Directory record from the tail (max comment length = 65535)
  const minOffset = Math.max(0, buffer.length - 22 - 65535);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === ZIP_EOCD_MAGIC) {
      const commentLen = buffer.readUInt16LE(i + 20);
      if (i + 22 + commentLen <= buffer.length) {
        eocdOffset = i;
        break;
      }
    }
  }

  const names: string[] = [];

  if (eocdOffset >= 0) {
    const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
    const cdSize = buffer.readUInt32LE(eocdOffset + 12);
    const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

    if (
      cdOffset > 0 &&
      cdOffset + cdSize <= eocdOffset &&
      totalEntries > 0 &&
      totalEntries <= 20000
    ) {
      let cursor = cdOffset;
      for (let idx = 0; idx < totalEntries && cursor + 46 <= cdOffset + cdSize; idx++) {
        if (buffer.readUInt32LE(cursor) !== ZIP_CD_MAGIC) break;
        const nameLen = buffer.readUInt16LE(cursor + 28);
        const extraLen = buffer.readUInt16LE(cursor + 30);
        const commentLen = buffer.readUInt16LE(cursor + 32);
        const nameStart = cursor + 46;
        const nameEnd = nameStart + nameLen;
        if (nameEnd > buffer.length) break;
        names.push(buffer.subarray(nameStart, nameEnd).toString("utf8").replace(/\\/g, "/"));
        cursor = nameEnd + extraLen + commentLen;
      }
    }
  }

  if (names.length > 0) {
    return names;
  }

  // Bounded local-file-header fallback when central directory could not be read
  let pos = 0;
  let count = 0;
  while (pos + 30 <= buffer.length && count < 20000) {
    if (buffer.readUInt32LE(pos) !== ZIP_LOCAL_MAGIC) break;
    const flags = buffer.readUInt16LE(pos + 6);
    const compressedSize = buffer.readUInt32LE(pos + 18);
    const nameLen = buffer.readUInt16LE(pos + 26);
    const extraLen = buffer.readUInt16LE(pos + 28);
    const nameStart = pos + 30;
    const nameEnd = nameStart + nameLen;
    if (nameEnd + extraLen > buffer.length) break;
    names.push(buffer.subarray(nameStart, nameEnd).toString("utf8").replace(/\\/g, "/"));
    count++;
    if ((flags & 0x0008) !== 0 && compressedSize === 0) {
      // Data descriptor without length in local header; stop walking local headers
      break;
    }
    const nextPos = nameEnd + extraLen + compressedSize;
    if (nextPos <= pos) break;
    pos = nextPos;
  }

  return names;
}

function detectOoxmlOfficeType(buffer: Buffer): DetectedVaultFileType | null {
  const entryNames = extractZipEntryNamesFromCentralDirectory(buffer);
  if (entryNames.length === 0) return null;

  const lower = new Set(entryNames.map((n) => n.toLowerCase()));
  if (!lower.has("[content_types].xml")) {
    return null;
  }

  const hasWordMain = lower.has("word/document.xml");
  const hasExcelMain =
    lower.has("xl/workbook.xml") ||
    entryNames.some((n) => /^xl\/worksheets\/[^/]+\.xml$/i.test(n));

  // Reject ambiguous polyglot OOXML archives claiming both or neither
  if (hasExcelMain && !hasWordMain) {
    return {
      kind: "xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      extension: ".xlsx",
      isOffice: true,
    };
  }

  if (hasWordMain && !hasExcelMain) {
    return {
      kind: "docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      extension: ".docx",
      isOffice: true,
    };
  }

  return null;
}

/**
 * Detects allowed document types strictly from raw file contents (magic bytes and ZIP OOXML structure).
 * Declared MIME types and filename extensions are completely ignored.
 */
export function detectAllowedVaultFileType(buffer: Buffer): DetectedVaultFileType | null {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return null;
  }

  if (isPdfBuffer(buffer)) {
    return {
      kind: "pdf",
      mimeType: "application/pdf",
      extension: ".pdf",
      isOffice: false,
    };
  }

  if (isPngBuffer(buffer)) {
    return {
      kind: "png",
      mimeType: "image/png",
      extension: ".png",
      isOffice: false,
    };
  }

  if (isJpegBuffer(buffer)) {
    return {
      kind: "jpeg",
      mimeType: "image/jpeg",
      extension: ".jpg",
      isOffice: false,
    };
  }

  if (isWebpBuffer(buffer)) {
    return {
      kind: "webp",
      mimeType: "image/webp",
      extension: ".webp",
      isOffice: false,
    };
  }

  const office = detectOoxmlOfficeType(buffer);
  if (office) {
    return office;
  }

  return null;
}

export function buildContentDispositionHeader(
  dispositionType: "inline" | "attachment",
  fileName: string
): string {
  const cleaned = (fileName || "document")
    .replace(/[\r\n"\\;/]+/g, "_")
    .replace(/[^\x20-\x7e]/g, "_")
    .trim() || "document";
  const encoded = encodeURIComponent((fileName || "document").replace(/[\r\n]+/g, "_"));
  return `${dispositionType}; filename="${cleaned.slice(0, 120)}"; filename*=UTF-8''${encoded}`;
}
