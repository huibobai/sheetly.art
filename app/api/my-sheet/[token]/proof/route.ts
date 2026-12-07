import { connection } from "next/server";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { proofImageResponse } from "@/lib/sheet-order/proof-image";

export const maxDuration = 30;

/** Proof bytes for a signed sheet link. The store URL is never returned. */
export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await context.params;
  return proofImageResponse(token, process.env, blobOrderStore(process.env));
}
