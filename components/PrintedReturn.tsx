"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

type Stage = "idle" | "paid" | "proof" | "review" | "error";

export function PrintedReturn() {
  const params = useSearchParams();
  const orderId = params.get("order") ?? "";
  const cancelled = params.get("cancel") === "1";
  const [stage, setStage] = useState<Stage>(cancelled ? "error" : "idle");
  const [note, setNote] = useState<string | null>(cancelled ? "The sandbox payment was cancelled. You can try again." : null);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [redoUsed, setRedoUsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const localPhoto =
    stage === "proof" && orderId && typeof window !== "undefined"
      ? sessionStorage.getItem(`sheetly-printed-photo:${orderId}`)
      : null;

  async function confirmPayment() {
    setBusy(true);
    setNote(null);
    try {
      const response = await fetch("/api/printed-test/capture", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId }),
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
      setNote("Add the photo again from the test page. The model still waits for a confirmed payment.");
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
      const body = (await response.json()) as { error?: string; proofUrl?: string | null; redoUsed?: boolean };
      if (!response.ok) {
        setNote(body.error ?? "The proof could not be made.");
        return;
      }
      setStage("proof");
      setProofUrl(body.proofUrl ?? null);
      setRedoUsed(Boolean(body.redoUsed));
      setNote(body.proofUrl ? "Proof ready." : "Proof ready from your photo. No model was used for the Original look.");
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

  return (
    <div className="container printed-test">
      <h1>Sandbox payment</h1>
      <p>{note ?? "Confirm the sandbox payment on the server before any proof is made."}</p>
      {stage === "idle" ? (
        <button className="btn btn-primary" type="button" disabled={busy || !orderId} onClick={() => void confirmPayment()}>
          {busy ? "Checking…" : "Confirm sandbox payment"}
        </button>
      ) : null}
      {stage === "paid" ? (
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void makeProof("generate")}>
          {busy ? "Making the proof…" : "Make the proof"}
        </button>
      ) : null}
      {stage === "proof" ? (
        <>
          {proofUrl || localPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="printed-proof" src={proofUrl ?? localPhoto ?? ""} alt="Proof" />
          ) : null}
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
          {redoUsed ? <p>The free redo is used. Approve this proof to continue.</p> : null}
        </>
      ) : null}
      {stage === "review" ? <p>A person reviews this order. It stays out of fulfilment.</p> : null}
      <p>
        <Link href="/printed-test">Back to the test</Link>
      </p>
    </div>
  );
}
