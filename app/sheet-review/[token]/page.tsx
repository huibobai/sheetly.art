import { connection } from "next/server";
import { notFound } from "next/navigation";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { readReviewToken } from "@/lib/sheet-order/review";

export const instant = false;

export const metadata = {
  title: "Review a sheet · sheetly.art",
  robots: { index: false, follow: false },
};

/** Unlisted. A buyer token is not a review token, so this page stays closed to the buyer. */
export default async function SheetReviewPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  if (!printedFlowEnabled()) {
    notFound();
  }
  const opened = readReviewToken(token, process.env);
  const store = blobOrderStore(process.env);
  const stored = opened && store ? await store.get(opened.orderId) : null;
  if (!opened || !stored) {
    notFound();
  }
  const order = stored.order;
  return (
    <div className="container printed-test">
      <h1>Review this sheet</h1>
      <p>Order {order.id}</p>
      <p>
        {order.draftOpenedAt
          ? "A draft is recorded. You can mark it shipped. Nothing is confirmed with the printer."
          : "Open a draft before you mark it shipped. This does not send the sheet to print on its own."}
      </p>
      <div className="printed-actions sheet-order-actions">
        <form method="post" action="/api/sheet-review">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="action" value="draft" />
          <button className="btn" type="submit">
            Open a draft
          </button>
        </form>
        <form method="post" action="/api/sheet-review">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="action" value="shipped" />
          <button className="btn btn-primary" type="submit" disabled={!order.draftOpenedAt}>
            Mark shipped
          </button>
        </form>
      </div>
    </div>
  );
}
