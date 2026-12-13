import assert from "node:assert/strict";
import { test } from "node:test";
import { SIGN_IN_PRIVACY_NOTICE } from "../lib/copy.ts";
import {
  buildSheetState,
  clearSheetState,
  loadSheetState,
  parseSheetState,
  saveSheetState,
  serializeSheetState,
  SHEET_STATE_VERSION,
} from "../lib/sheet-state.ts";

const STORED = "https://abcdefgh.supabase.co/storage/v1/object/authenticated/uploads_private/11111111-2222-3333-4444-555555555555/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.webp";
const FAL = "https://v3.fal.media/files/example/sticker.png";

function memory() {
  const bag = new Map();
  return {
    getItem: (key) => bag.get(key) ?? null,
    setItem: (key, value) => bag.set(key, value),
    removeItem: (key) => bag.delete(key),
  };
}

const settings = { count: 9, size: "a4", background: "white", padding: 12 };

test("sheet state round-trips and drops secrets and blob previews", () => {
  const built = buildSheetState({
    intent: "download",
    guestUserId: "11111111-2222-3333-4444-555555555555",
    photos: [
      {
        id: "photo-1",
        storedUrl: STORED,
        style: "cartoon",
        results: { cartoon: FAL },
        resultKeys: { cartoon: "11111111-2222-3333-4444-555555555555/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.webp|cartoon|ab12cd34" },
      },
      {
        id: "local",
        storedUrl: "blob:http://localhost/abc",
        style: null,
        results: {},
      },
    ],
    selectedId: "photo-1",
    settings,
  });
  assert.equal(built.ok, true);
  const storage = memory();
  assert.equal(saveSheetState(storage, built.value), true);
  const loaded = loadSheetState(storage);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.value.version, SHEET_STATE_VERSION);
  assert.equal(loaded.value.intent, "download");
  assert.equal(loaded.value.photos.length, 1);
  assert.equal(loaded.value.photos[0].storedUrl, STORED);
  assert.equal(loaded.value.photos[0].results.cartoon, FAL);
  assert.match(loaded.value.photos[0].resultKeys.cartoon, /\|cartoon\|ab12cd34$/);
  const legacy = parseSheetState(JSON.stringify({ ...JSON.parse(serializeSheetState(loaded.value)), photos: [{ id: "photo-1", storedUrl: STORED, style: "cartoon", results: { cartoon: FAL } }] }));
  assert.equal(legacy.ok, true);
  assert.deepEqual(legacy.value.photos[0].resultKeys, {});
  assert.equal(JSON.stringify(loaded.value).includes("access_token"), false);
  assert.equal(JSON.stringify(loaded.value).includes("blob:"), false);
  clearSheetState(storage);
  assert.equal(loadSheetState(storage).reason, "empty");
});

test("a version mismatch is rejected and not applied", () => {
  const built = buildSheetState({
    intent: "save",
    guestUserId: null,
    photos: [{ id: "photo-1", storedUrl: STORED, style: null, results: {} }],
    selectedId: "photo-1",
    settings,
  });
  const raw = JSON.parse(serializeSheetState(built.value));
  raw.version = 2;
  raw.accessToken = "secret-token";
  const parsed = parseSheetState(JSON.stringify(raw));
  assert.deepEqual(parsed, { ok: false, reason: "version" });
  assert.equal(parseSheetState("{").reason, "invalid");
  assert.equal(parseSheetState("").reason, "empty");
});

test("download intent without a stored photo is not persisted", () => {
  const built = buildSheetState({
    intent: "download",
    guestUserId: null,
    photos: [{ id: "local", storedUrl: null, style: null, results: {} }],
    selectedId: null,
    settings,
  });
  assert.deepEqual(built, { ok: false, reason: "no-stored-photos" });
});

test("sign-in note keeps the private-storage line and does not name an image vendor", () => {
  assert.match(SIGN_IN_PRIVACY_NOTICE, /photo/i);
  assert.match(SIGN_IN_PRIVACY_NOTICE, /private storage/);
  assert.doesNotMatch(SIGN_IN_PRIVACY_NOTICE, /fal\.ai|Black Forest Labs|FLUX/i);
});
