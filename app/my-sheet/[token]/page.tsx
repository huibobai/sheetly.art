import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { RETURNS_LINE } from "@/lib/printed-test/email";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { loadSheetView } from "@/lib/sheet-order/actions";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { CONTACT_EMAIL } from "@/lib/site-contact";

export const metadata = {
  title: "Your sheet · sheetly.art",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={null}>
      <Gate params={params} />
    </Suspense>
  );
}

async function Gate({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  if (!printedTestEnabled()) {
    notFound();
  }
  const { token } = await params;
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
      {view.proofHref ? (
        <section className="printed-proof-block" aria-label="Proof">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="printed-proof" src={view.proofHref} alt="Your proof" />
        </section>
      ) : null}
      <p>{view.note}</p>
      {view.canRedo || view.canApprove ? (
        <div className="printed-actions">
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
      <p>{RETURNS_LINE}</p>
      <p>
        Questions? <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </p>
      <p>Sheetly</p>
    </div>
  );
}
