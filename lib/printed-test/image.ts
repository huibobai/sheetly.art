export function decodeImage(value: unknown): Buffer | null {
  if (typeof value !== "string") {
    return null;
  }
  const raw = value.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "").replace(/\s+/g, "");
  if (!raw || !/^[A-Za-z0-9+/=]+$/.test(raw)) {
    return null;
  }
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length < 32 || bytes.length > 3_500_000) {
    return null;
  }
  return bytes;
}
