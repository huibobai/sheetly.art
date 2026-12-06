import { connection } from "next/server";
import sharp from "sharp";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { buildPrintSheet } from "@/lib/printed-test/print-file";

export const maxDuration = 30;

let sheet: Promise<Buffer> | null = null;

function printSheet(): Promise<Buffer> {
  sheet ??= (async () => {
    const source = await sharp({
      create: { width: 240, height: 240, channels: 3, background: { r: 210, g: 120, b: 40 } },
    })
      .png()
      .toBuffer();
    return buildPrintSheet(source);
  })();
  return sheet;
}

/** The A5 print file for the preview Printful check. No model call. */
export async function GET() {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const png = await printSheet();
  return new Response(new Uint8Array(png), {
    headers: {
      "content-type": "image/png",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
