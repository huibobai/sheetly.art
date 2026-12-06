import { previewMask, renderStickerPreview } from "@/lib/style-preview";
import type { StickerStyle } from "@/lib/sticker-styles";

type RenderRequest = {
  kind: "mask" | "paint";
  job: number;
  width: number;
  height: number;
  style?: StickerStyle;
  pixels: ArrayBuffer;
  mask?: ArrayBuffer;
};

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<RenderRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

scope.onmessage = (event: MessageEvent<RenderRequest>) => {
  const message = event.data;
  try {
    const pixels = new Uint8ClampedArray(message.pixels);
    if (message.kind === "mask") {
      const mask = previewMask(pixels, message.width, message.height);
      const copy = mask.slice();
      scope.postMessage({ kind: "mask", job: message.job, mask: copy.buffer }, [copy.buffer]);
      return;
    }
    const mask = message.mask
      ? new Uint8Array(message.mask)
      : previewMask(pixels, message.width, message.height);
    const painted = renderStickerPreview(pixels, message.width, message.height, message.style as StickerStyle, mask);
    const copy = painted.data.slice();
    scope.postMessage(
      {
        kind: "paint",
        job: message.job,
        width: painted.width,
        height: painted.height,
        pixels: copy.buffer,
      },
      [copy.buffer],
    );
  } catch (error) {
    scope.postMessage({
      kind: "error",
      job: message.job,
      message: error instanceof Error ? error.message : "preview failed",
    });
  }
};
