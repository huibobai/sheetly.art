"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

type Stage = "idle" | "paid" | "proof" | "review" | "error";

function shownError(customer: boolean, error: string | undefined, fallback: string) {
  const text = error ?? fallback;
  if (!customer) {
    return text;
  }
  return text.replaceAll("sandbox payment", "payment").replaceAll("test proof", "proof");
}

export function PrintedReturn({ customer = false }: { customer?: boolean }) {
  const params = useSearchParams();
  const orderId = params.get("order") ?? "";
  const cancelled = params.get("cancel") === "1";
  const [stage, setStage] = useState<Stage>(cancelled ? "error" : "idle");
  const [note, setNote] = useState<string | null>(
    cancelled ? (customer ? "The payment was cancelled. You can try again." : "The sandbox payment was cancelled. You can try again.") : null,
  );
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [redoUsed, setRedoUsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pictureMissing, setPictureMissing] = useState(false);

  useEffect(() => {
    if (!orderId || cancelled) {
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/printed-test/order?order=${encodeURIComponent(orderId)}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          return;
        }
        const body = (await response.json()) as {
          status?: string;
          redoUsed?: boolean;
          hasProof?: boolean;
          proofHref?: string | null;
        };
        if (body.hasProof && body.proofHref) {
          setProofUrl(body.proofHref);
          setRedoUsed(Boolean(body.redoUsed));
          setPictureMissing(false);
          setStage(body.status === "in_review" ? "review" : "proof");
          setNote(body.status === "in_review" ? "In review. Nothing is sent to print automatically." : "Proof ready.");
          return;
        }
        if (body.status === "paid") {
          setStage("paid");
          setNote("Payment confirmed. The proof has not been made yet.");
        }
      } catch {
        // A cancelled load or a missing order leaves the confirm button in place.
      }
    })();
    return () => controller.abort();
  }, [orderId, cancelled]);

  async function confirmPayment() {
    setBusy(true);
    setNote(null);
    try {
      const image = sessionStorage.getItem(`sheetly-printed-photo:${orderId}`);
      const response = await fetch("/api/printed-test/capture", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(image ? { orderId, image } : { orderId }),
      });
      const body = (await response.json()) as { error?: string; status?: string };
      if (!response.ok) {
        setStage("error");
        setNote(body.error ?? "That payment could not be confirmed.");
        return;
      }
      setStage("paid");
      setNote("Payment confirmed. The proof has not been made yet.");
    } catch {
      setStage("error");
      setNote("That payment could not be confirmed.");
    } finally {
      setBusy(false);
    }
  }

  async function makeProof(action: "generate" | "redo") {
    const image = sessionStorage.getItem(`sheetly-printed-photo:${orderId}`);
    if (!image) {
      setNote(
        customer
          ? "Add the photo again from the order page. The model still waits for a confirmed payment."
          : "Add the photo again from the test page. The model still waits for a confirmed payment.",
      );
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const response = await fetch("/api/printed-test/proof", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId, action, image }),
      });
      const body = (await response.json()) as { error?: string; proofHref?: string | null; redoUsed?: boolean };
      if (!response.ok) {
        setNote(shownError(customer, body.error, "The proof could not be made."));
        return;
      }
      setStage("proof");
      setPictureMissing(false);
      setProofUrl(body.proofHref ?? null);
      setRedoUsed(Boolean(body.redoUsed));
      setNote(body.proofHref ? "Proof ready." : "Proof ready from your photo. No model was used for the Original look.");
    } catch {
      setNote("The proof could not be made.");
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    setBusy(true);
    try {
      const response = await fetch("/api/printed-test/proof", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId, action: "approve" }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        setNote(body.error ?? "That approval could not be saved.");
        return;
      }
      setStage("review");
      setNote("In review. Nothing is sent to print automatically.");
    } catch {
      setNote("That approval could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  function reportDisplay(ok: boolean) {
    if (!orderId) {
      return;
    }
    void fetch("/api/printed-test/proof-trace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orderId, ok }),
    }).catch(() => undefined);
  }

  const showProof = stage === "proof" || stage === "review";
  const localPhoto =
    showProof && !proofUrl && orderId && typeof window !== "undefined"
      ? sessionStorage.getItem(`sheetly-printed-photo:${orderId}`)
      : null;

  return (
    <div className="container printed-test">
      <h1>{customer ? "Your payment" : "Sandbox payment"}</h1>
      {showProof ? (
        <section className="printed-proof-block" aria-label="Proof">
          {(proofUrl || localPhoto) && !pictureMissing ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="printed-proof"
              src={proofUrl ?? localPhoto ?? ""}
              alt="Styled proof"
              onLoad={(event) => {
                const image = event.currentTarget;
                if (image.naturalWidth < 2 || image.naturalHeight < 2) {
                  setPictureMissing(true);
                  reportDisplay(false);
                  return;
                }
                reportDisplay(true);
              }}
              onError={() => {
                setPictureMissing(true);
                reportDisplay(false);
              }}
            />
          ) : (
            <p>{pictureMissing ? "The proof was made, but the picture was not kept." : note}</p>
          )}
          {proofUrl && !pictureMissing ? <p>{note}</p> : null}
          {stage === "proof" ? (
            <div className="printed-actions">
              {redoUsed ? null : (
                <button className="btn" type="button" disabled={busy} onClick={() => void makeProof("redo")}>
                  Use the free redo
                </button>
              )}
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void approve()}>
                Approve proof
              </button>
            </div>
          ) : (
            <p>A person reviews this order. It stays out of fulfilment.</p>
          )}
          {redoUsed && stage === "proof" ? <p>The free redo is used. Approve this proof to continue.</p> : null}
        </section>
      ) : (
        <>
          <p>{note ?? (customer ? "Confirm the payment on the server before any proof is made." : "Confirm the sandbox payment on the server before any proof is made.")}</p>
          {stage === "idle" ? (
            <button className="btn btn-primary" type="button" disabled={busy || !orderId} onClick={() => void confirmPayment()}>
              {busy ? "Checking…" : customer ? "Confirm payment" : "Confirm sandbox payment"}
            </button>
          ) : null}
          {stage === "paid" ? (
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void makeProof("generate")}>
              {busy ? "Making the proof…" : "Make the proof"}
            </button>
          ) : null}
        </>
      )}
      <p>
        <Link href={customer ? "/order-sheet" : "/printed-test"}>{customer ? "Back to your order" : "Back to the test"}</Link>
      </p>
    </div>
  );
}
