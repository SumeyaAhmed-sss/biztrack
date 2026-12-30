import { MAX_RECEIPT_BYTES } from "#/domain/receipts";

import { AppError } from "./app-error";
import { files, readAll } from "./files";

export { MAX_RECEIPT_BYTES };

const SIGNATURES = [
  { mime: "image/jpeg", ext: "jpg", magic: [0xff, 0xd8, 0xff] },
  { mime: "image/png", ext: "png", magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: "application/pdf", ext: "pdf", magic: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
] as const;

export type ReceiptType = { mime: (typeof SIGNATURES)[number]["mime"]; ext: string };

/** Detect the real file type from its first bytes — never trust the browser's MIME type. */
export function detectReceiptType(bytes: Uint8Array): ReceiptType | null {
  for (const sig of SIGNATURES) {
    if (sig.magic.every((b, i) => bytes[i] === b)) return { mime: sig.mime, ext: sig.ext };
  }
  return null;
}

export function validateReceipt(bytes: Uint8Array): ReceiptType {
  if (bytes.byteLength === 0) throw new AppError("The receipt file is empty.");
  if (bytes.byteLength > MAX_RECEIPT_BYTES)
    throw new AppError("Receipt is too large. The maximum size is 4 MB.");
  const type = detectReceiptType(bytes);
  if (!type) throw new AppError("Receipts must be JPG, PNG or PDF files.");
  return type;
}

const PREFIX = "receipts/";

/** Storage key of a stored receipt, refusing anything that could escape its prefix. */
function keyOf(relPath: string): string {
  if (!/^\d+\/[A-Za-z0-9-]+\.(jpg|png|pdf)$/.test(relPath))
    throw new AppError("Invalid file path.", 400);
  return PREFIX + relPath;
}

/** Validate and store a receipt. Returns the stored path ("<businessId>/<uuid>.<ext>"). */
export async function saveReceipt(
  businessId: number,
  file: Blob,
): Promise<{ path: string; mime: string }> {
  if (file.size > MAX_RECEIPT_BYTES)
    throw new AppError("Receipt is too large. The maximum size is 4 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = validateReceipt(bytes);
  const rel = `${businessId}/${crypto.randomUUID()}.${type.ext}`;
  await files().put(keyOf(rel), bytes, type.mime);
  return { path: rel, mime: type.mime };
}

export async function readReceipt(relPath: string): Promise<Uint8Array> {
  const obj = await files().get(keyOf(relPath));
  if (!obj) throw new AppError("The receipt file is missing.", 404);
  return readAll(obj.body);
}

/** Best-effort delete (missing files are ignored). */
export async function deleteReceipt(relPath: string | null | undefined): Promise<void> {
  if (!relPath) return;
  try {
    await files().delete(keyOf(relPath));
  } catch (err) {
    console.error("[storage] failed to delete", relPath, err);
  }
}

/** Total bytes stored under a prefix (admin storage overview). */
export async function prefixSize(prefix: string): Promise<number> {
  return (await files().list(prefix)).reduce((total, f) => total + f.size, 0);
}
