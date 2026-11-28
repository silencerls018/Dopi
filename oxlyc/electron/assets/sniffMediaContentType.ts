// Identify imported image/video bytes independently of their reported content type.
export function sniffMediaContentType(bytes: Uint8Array): string | null {
  const startsWith = (...values: number[]): boolean => values.every((value, index) => bytes[index] === value);
  if (startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (startsWith(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (Buffer.from(bytes.subarray(0, 6)).toString("ascii") === "GIF87a" || Buffer.from(bytes.subarray(0, 6)).toString("ascii") === "GIF89a") {
    return "image/gif";
  }
  if (Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  if (Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "AVI ") {
    return "video/x-msvideo";
  }
  if (startsWith(0x42, 0x4d)) return "image/bmp";
  if (startsWith(0x00, 0x00, 0x01, 0x00)) return "image/x-icon";
  if (startsWith(0x49, 0x49, 0x2a, 0x00) || startsWith(0x4d, 0x4d, 0x00, 0x2a)) return "image/tiff";
  if (startsWith(0x1a, 0x45, 0xdf, 0xa3)) return "video/webm";
  if (Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "OggS") return "video/ogg";
  if (startsWith(0x00, 0x00, 0x01, 0xba) || startsWith(0x00, 0x00, 0x01, 0xb3)) return "video/mpeg";
  const fileTypeBrand = Buffer.from(bytes.subarray(4, 12)).toString("ascii");
  if (/^ftyp(?:avif|avis)/.test(fileTypeBrand)) return "image/avif";
  if (/^ftyp(?:heic|heix|hevc|hevx|mif1|msf1)/.test(fileTypeBrand)) return "image/heic";
  if (/^ftypqt\s*/i.test(fileTypeBrand)) return "video/quicktime";
  if (/^ftypm4v/i.test(fileTypeBrand)) return "video/x-m4v";
  if (fileTypeBrand.startsWith("ftyp")) return "video/mp4";
  const textPrefix = Buffer.from(bytes).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if (/^(?:<\?xml[^>]*>\s*)?<svg(?:\s|>)/i.test(textPrefix)) return "image/svg+xml";
  return null;
}

