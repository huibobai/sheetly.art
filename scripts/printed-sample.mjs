import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { buildPrintSheet, buildProofJpeg, readPrintSpec } from "../lib/printed-test/print-file.ts";
import { createDraftAndDelete, printfulDraftPayload } from "../lib/printed-test/printful.ts";

const source = readFileSync("/cursor/stores/bot/sheetly-raw/pet.jpg");
const png = await buildPrintSheet(source);
const jpg = await buildProofJpeg(png);
const dir = "/opt/cursor/artifacts";
mkdirSync(dir, { recursive: true });
const printPath = `${dir}/printed-test-print.png`;
const proofPath = `${dir}/printed-test-proof.jpg`;
writeFileSync(printPath, png);
writeFileSync(proofPath, jpg);
const spec = await readPrintSpec(png);
const draft = await createDraftAndDelete({
  token: process.env.PRINTFUL_API_TOKEN,
  payload: printfulDraftPayload({
    orderId: "11111111-1111-4111-8111-111111111111",
    address: {
      fullName: "Sheetly Test",
      line1: "1 Test Street",
      line2: "",
      city: "Austin",
      state: "TX",
      postalCode: "73301",
      country: "US",
    },
    fileUrl: "https://example.invalid/printed-test.png",
  }),
});
console.log(
  JSON.stringify({
    printPath,
    proofPath,
    spec,
    printBytes: statSync(printPath).size,
    proofBytes: statSync(proofPath).size,
    draft,
  }),
);
