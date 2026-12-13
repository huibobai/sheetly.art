import { STICKER_STYLES, STYLE_LABELS } from "@/lib/sticker-styles";

export type LookChoice = {
  id: string;
  name: string;
  image: string;
};

/**
 * Homepage samples only cover some looks. Before a photo is uploaded, those
 * are the tiles. After upload, every look stays, and a missing sample uses
 * the customer's photo.
 */
export function lookChoices(
  photoUrl: string | null,
  samples?: Partial<Record<string, string>>,
  options?: { picturedOnly?: boolean },
): LookChoice[] {
  const picturedOnly = options?.picturedOnly === true;
  const fallback = picturedOnly ? null : photoUrl;
  const styles: LookChoice[] = [];
  for (const id of STICKER_STYLES) {
    const image = samples ? (samples[id] ?? fallback) : `/styles/${id}.webp`;
    if (image) {
      styles.push({ id, name: STYLE_LABELS[id], image });
    }
  }
  return [
    ...styles,
    {
      id: "photo",
      name: "Original",
      image: photoUrl ?? samples?.photo ?? "/styles/original.svg",
    },
  ];
}
