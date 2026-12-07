import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { RETURNS_LINE } from "@/lib/printed-test/email";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { loadSheetView } from "@/lib/sheet-order/actions";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { readSheetToken } from "@/lib/sheet-order/token";
import { CONTACT_EMAIL } from "@/lib/site-contact";

export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!printedTestEnabled() || !readSheetToken(token, process.env)) {
    notFound();
  }
  return {
    title: "Your sheet · sheetly.art",
    robots: { index: false, follow: false },
    referrer: "no-referrer" as const,
  };
}

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!printedTestEnabled() || !readSheetToken(token, process.env)) {
    notFound();
  }
  return (
    <Suspense fallback={null}>
      <OrderBody token={token} />
    </Suspense>
  );
}

async function OrderBody({ token }: { token: string }) {
  await connection();
  const store = blobOrderStore(process.env);
  const loaded = store ? await loadSheetView(store, token, process.env) : null;
  if (!loaded) {
    notFound();
  }
  const { view } = loaded;
  const action = `/api/my-sheet/${encodeURIComponent(token)}`;
  return (
    <div className="container printed-test">
      <h1>{view.heading}</h1>
      <div className="sheet-order-meta">
        <p>{view.orderLine}</p>
        <p>{view.offerLine}</p>
      </div>
      {view.proofHref ? (
        <section className="printed-proof-block" aria-label="Proof">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="printed-proof" src={view.proofHref} alt="Your proof" />
        </section>
      ) : null}
      <p>{view.note}</p>
      {view.canRedo || view.canApprove ? (
        <div className="printed-actions sheet-order-actions">
          {view.canRedo ? (
            <form method="post" action={action}>
              <input type="hidden" name="action" value="redo" />
              <button className="btn" type="submit">
                Use the free redo
              </button>
            </form>
          ) : null}
          {view.canApprove ? (
            <form method="post" action={action}>
              <input type="hidden" name="action" value="approve" />
              <button className="btn btn-primary" type="submit">
                Approve proof
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
      {view.redoUsed && view.status === "proof_ready" ? <p>The free redo is used. Approve this proof to continue.</p> : null}
      <div className="sheet-order-fine">
        <p>{RETURNS_LINE}</p>
        <p>
          Questions? <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
        </p>
      </div>
    </div>
  );
}
