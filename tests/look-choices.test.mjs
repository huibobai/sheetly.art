import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { lookChoices } from "../lib/look-choices.ts";
import { STICKER_STYLES, STYLE_LABELS } from "../lib/sticker-styles.ts";

const samples = {
  photo: "/styles/photo.webp",
  cartoon: "/home/pet-cartoon.webp",
  "pixel-art": "/home/pet-pixel-art.webp",
};

test("an uploaded photo offers all nine looks", () => {
  const photo = "blob:customer-photo";
  const choices = lookChoices(photo, samples);
  assert.deepEqual(
    choices.map((choice) => choice.id),
    [...STICKER_STYLES, "photo"],
  );
  assert.equal(choices.length, 9);
  const byId = Object.fromEntries(choices.map((choice) => [choice.id, choice]));
  assert.equal(byId.cartoon.image, samples.cartoon);
  assert.equal(byId.cartoon.name, "Cartoon");
  assert.equal(byId["pixel-art"].image, samples["pixel-art"]);
  assert.equal(byId["pixel-art"].name, "Pixel Art");
  for (const id of ["kawaii", "watercolor", "anime", "sketch", "clay", "outline"]) {
    assert.equal(byId[id].image, photo);
    assert.equal(byId[id].name, STYLE_LABELS[id]);
  }
  assert.equal(byId.photo.name, "Original");
  assert.equal(byId.photo.image, photo);
  assert.equal(choices.every((choice) => choice.image.length > 0), true);
});

test("the empty homepage demo keeps only the pictured looks", () => {
  const demo = lookChoices(null, samples, { picturedOnly: true });
  assert.deepEqual(
    demo.map((choice) => choice.name),
    ["Cartoon", "Pixel Art", "Original"],
  );
  assert.equal(demo.every((choice) => choice.image.length > 0), true);
  assert.equal(demo.some((choice) => choice.image.includes("watercolor")), false);
});

test("the uploaded picker is what StyleChoices renders", () => {
  const creator = readFileSync(new URL("../components/StickerCreator.tsx", import.meta.url), "utf8");
  assert.match(creator, /lookChoices\(photoUrl \?\? null, samples\)/);
  assert.match(creator, /picturedOnly: true/);
  assert.doesNotMatch(creator, /filter\(\(option\) => option\.image\)/);
});
