# Style preview analysis (before this change)

Read from `components/StickerCreator.tsx`, `components/StickerSheet.tsx`, `app/api/generate/route.ts`, and `lib/sticker-sheet.ts` on main (`1d28bf3`).

## What a "style preview" actually is

There are three different pictures, and only one of them waits on the network.

1. **Style chips** (`StyleChoices` in `StickerCreator.tsx`). Each look is a static file, `/styles/{id}.webp` (cartoon, kawaii, watercolor, pixel-art, anime, sketch, clay, outline). Nothing is called per style. The Photo chip uses the visitor's own preview URL. These images are not generated.

2. **The styled photo**, which is what feels slow. Choosing a look sets `photo.style`. A `useEffect` then calls `POST /api/generate` once per photo that does not already have `results[style]`. One in-flight lock (`styleRunLockRef`) blocks further picks until that call finishes. The sheet and the thumbnail keep showing the original photo, plus a "Styling…" state, until the response arrives.

3. **The sheet canvas**. `StickerSheet` loads the artwork and runs `drawStickerSheetAsync` (client die-cut) at preview scale (long edge 1200px, work size capped at 460px). After that paint it also runs `warmPrintDieCuts` at full print scale in idle time. Count, size, and border changes are debounced 200ms. This work is local. It does not call the model.

## What is called per style

Only when a look is applied to a photo that has no cached result for that look:

| Step | Where | Paid? |
| --- | --- | --- |
| `POST /api/generate` | `StickerCreator.tsx` `requestStyledImage` | the route is the paid path |
| Session check | `app/api/generate/route.ts` | no |
| Rights + blocklist | same file, before the model | no |
| Short-lived storage URL | `urlForFal` | no |
| `consume_generation_quota` RPC | same route | no (database counter) |
| `fal.subscribe("fal-ai/flux-pro/kontext")` | same route, one image, png, poll every 200ms | yes, one image per photo per new look |

A second pick of a look already stored in `photo.results` does not call the route. "Use on every photo" starts one call per photo that is missing that look. Calls are not parallel: the lock stops another look from starting while one is running.

The chip thumbnails do not call this route. Applying a look does, at full quality, before download.

## Where the time goes

Almost all of the wait is the model call: queue, generation, and the 200ms poll. The route's own comment estimates the faster poll saves about 150ms. Signing the upload and the quota RPC run in parallel with each other and are small next to the model.

After the image URL comes back, the browser loads it (private or generated URLs go through `GET /api/sheet-image`) and rebuilds the die-cut preview. That is local CPU. `warmPrintDieCuts` then builds the print-resolution cut in the background, which can contend with the next click but is not the first wait.

So a style preview is slow because the full paid image is generated at click time, one photo at a time, and nothing is shown for that look until it returns.

## What this change does about it

Chips and the sheet show a small client-side preview of the visitor's photo for every look as soon as the photo is added (parallel, no model, no queue). The paid call stays one image per styled photo and moves to download, when the print file is built. Picking a look no longer starts a paid call, so trying several looks does not add calls.
