"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { compressImage } from "@/lib/compress-image";
import { STYLE_LABELS, STICKER_STYLES } from "@/lib/sticker-styles";

const LOOKS = [
  ...STICKER_STYLES.map((id) => ({ id, label: STYLE_LABELS[id] })),
  { id: "photo", label: "Original" },
];

export function PrintedTestFlow({ customer = false }: { customer?: boolean }) {
  const [look, setLook] = useState("cartoon");
  const [email, setEmail] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState({
    fullName: "",
    line1: "",
    line2: "",
    city: "",
    state: "",
    postalCode: "",
  });

  function setField(key: keyof typeof address, value: string) {
    setAddress((current) => ({ ...current, [key]: value }));
  }

  async function onFile(next: File | null) {
    setFile(next);
    setPreview(null);
    if (!next) {
      return;
    }
    try {
      const compressed = await compressImage(next);
      setPreview(URL.createObjectURL(compressed.blob));
      setFile(new File([compressed.blob], `photo.${compressed.extension}`, { type: compressed.contentType }));
    } catch {
      setNote("That photo could not be read. Try another one.");
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setNote(null);
    if (!file) {
      setNote("Add a photo first. The model is not called until after payment.");
      return;
    }
    if (customer && !email.includes("@")) {
      setNote("Add an email so we can write about this order.");
      return;
    }
    setBusy(true);
    try {
      const image = await fileToDataUrl(file);
      const response = await fetch(customer ? "/api/order-sheet" : "/api/printed-test/order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          look,
          email: customer ? email : undefined,
          image: customer ? image : undefined,
          address: { ...address, country: "US" },
        }),
      });
      const body = (await response.json()) as { orderId?: string; approveUrl?: string; error?: string };
      if (!response.ok || !body.orderId || !body.approveUrl) {
        setNote(body.error ?? (customer ? "Checkout isn't available in this preview yet." : "Sandbox checkout isn't available in this preview yet."));
        return;
      }
      const dataUrl = customer ? image : await fileToDataUrl(file);
      sessionStorage.setItem(`sheetly-printed-photo:${body.orderId}`, dataUrl);
      if (customer) {
        sessionStorage.setItem(`sheetly-printed-email:${body.orderId}`, email.trim());
      }
      sessionStorage.setItem(`sheetly-printed-look:${body.orderId}`, look);
      window.location.assign(body.approveUrl);
    } catch {
      setNote(customer ? "Checkout isn't available in this preview yet." : "Sandbox checkout isn't available in this preview yet.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container printed-test">
      <h1>{customer ? "Order a sheet" : "Printed sheet test"}</h1>
      {customer ? (
        <p>An A5 sticker sheet. $19.99, shipped in the US. A person checks every sheet before it prints.</p>
      ) : (
        <p>A US sheet for $19.99 in the PayPal sandbox. This is not the $3.99 download pack.</p>
      )}
      <p>
        The free looks stay on the <Link href="/#upload">home page</Link>. They do not call the model.
      </p>
      <ul>
        <li>Picking a look here does not call the model.</li>
        <li>
          {customer
            ? "After your payment is confirmed you can approve the proof, or use one free redo, then approve."
            : "After a confirmed sandbox payment you can approve the proof, or use one free redo, then approve."}
        </li>
        <li>A person reviews the sheet. It is not sent to print on its own.</li>
      </ul>
      <form onSubmit={onSubmit}>
        <div className="printed-frame" data-testid="printed-frame">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" />
          ) : null}
        </div>
        <label>
          Photo
          <input
            className="field"
            type="file"
            accept="image/*"
            onChange={(event) => void onFile(event.target.files?.[0] ?? null)}
          />
        </label>
        <fieldset>
          <legend>Look</legend>
          <div className="printed-looks">
            {LOOKS.map((item) => (
              <label key={item.id}>
                <input
                  type="radio"
                  name="look"
                  value={item.id}
                  checked={look === item.id}
                  onChange={() => setLook(item.id)}
                />
                {item.label}
              </label>
            ))}
          </div>
        </fieldset>
        {customer ? (
          <label>
            Email
            <input className="field" type="email" value={email} autoComplete="email" onChange={(event) => setEmail(event.target.value)} required />
          </label>
        ) : null}
        <label>
          Full name
          <input className="field" value={address.fullName} autoComplete="name" onChange={(event) => setField("fullName", event.target.value)} required />
        </label>
        <label>
          Street address
          <input className="field" value={address.line1} autoComplete="address-line1" onChange={(event) => setField("line1", event.target.value)} required />
        </label>
        <label>
          Apartment, suite (optional)
          <input className="field" value={address.line2} autoComplete="address-line2" onChange={(event) => setField("line2", event.target.value)} />
        </label>
        <label>
          City
          <input className="field" value={address.city} autoComplete="address-level2" onChange={(event) => setField("city", event.target.value)} required />
        </label>
        <label>
          State
          <input className="field" value={address.state} autoComplete="address-level1" maxLength={2} onChange={(event) => setField("state", event.target.value)} required />
        </label>
        <label>
          ZIP code
          <input className="field" value={address.postalCode} autoComplete="postal-code" inputMode="numeric" onChange={(event) => setField("postalCode", event.target.value)} required />
        </label>
        <p data-testid="printed-price">{customer ? "$19.99 USD, shipped in the US." : "$19.99 USD · United States · PayPal sandbox"}</p>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? (customer ? "Opening PayPal…" : "Opening sandbox…") : customer ? "Pay with PayPal" : "Pay $19.99 in the sandbox"}
        </button>
        {note ? (
          <p role="status">{note}</p>
        ) : null}
      </form>
      <p className={customer ? "order-sheet-links" : undefined}>
        <Link href={customer ? "/terms" : "/printed-test/terms"}>{customer ? "Terms" : "Draft terms"}</Link>
        {" · "}
        <Link href={customer ? "/privacy" : "/printed-test/privacy"}>Privacy</Link>
        {" · "}
        <Link href={customer ? "/refunds" : "/printed-test/refund"}>Refund</Link>
        {" · "}
        <Link href={customer ? "/shipping" : "/printed-test/shipping"}>Shipping</Link>
      </p>
    </div>
  );
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("read"));
    reader.readAsDataURL(file);
  });
}
