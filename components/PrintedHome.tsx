import { Suspense } from "react";
import Link from "next/link";
import { StickerCreator } from "@/components/StickerCreator";
import { UploadLink } from "@/components/UploadLink";
import { packNoteFromQuery } from "@/lib/pack-copy";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { siteCopy } from "@/lib/site-copy";
import { STICKER_STYLES, STYLE_LABELS } from "@/lib/sticker-styles";

const SOURCES = [
  { src: "/home/portrait.webp", alt: "An adult" },
  { src: "/home/apple.webp", alt: "An apple" },
  { src: "/styles/photo.webp", alt: "A photograph of a cat" },
] as const;

const FINISHED_SHEET = "/home/sheet.webp";

type HomeSearch = Promise<{ [key: string]: string | string[] | undefined }>;

/** Printed homepage. Production keeps the print-at-home page while the launch switch is off. */
export function PrintedHome({ searchParams }: { searchParams: HomeSearch }) {
  const copy = siteCopy();
  return (
    <>
      <section className="hero home-hero">
        <div className="container home-intro">
          <div className="stage-copy">
            <h1>Your photo, now a sticker sheet</h1>
            <p className="lead">{copy.heroLead}</p>
            <p className="home-price">$19.99. Free shipping in the US.</p>
            <UploadLink />
          </div>
          <figure className="home-transform">
            <div className="home-sources">
              {SOURCES.map((item) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={item.src} src={item.src} alt={item.alt} />
              ))}
            </div>
            <span className="home-arrow" aria-hidden="true">
              <svg viewBox="0 0 48 24" width="48" height="24">
                <path d="M2 12h40M32 4l10 8-10 8" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="home-sheet" src={FINISHED_SHEET} alt="A finished A5 sticker sheet" />
            <figcaption>One photo, or several, becomes one A5 kiss-cut sheet.</figcaption>
          </figure>
        </div>
      </section>

      <section className="home-editor">
        <div className="container stage-grid">
          <Suspense fallback={<p className="muted">Getting the scissors out…</p>}>
            <HomeEditor searchParams={searchParams} />
          </Suspense>
        </div>
      </section>

      <section className="band band-steps">
        <div className="container">
          <div className="section-head">
            <h2>Four steps</h2>
            <p className="lead">Add photos, pick a look, see the sheet, then order it.</p>
          </div>
          <ol className="steps home-steps">
            <li>
              <span className="num">1</span>
              <div className="home-step-pic">
                {SOURCES.map((item) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={item.src} src={item.src} alt="" />
                ))}
              </div>
              <h3>Add photos</h3>
              <p>One photo or several. People, pets, and everyday things.</p>
            </li>
            <li>
              <span className="num">2</span>
              <div className="home-step-pic">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/styles/cartoon.webp" alt="Cartoon look" />
              </div>
              <h3>Pick a look</h3>
              <p>Nine looks. One of them keeps the photo as it is.</p>
            </li>
            <li>
              <span className="num">3</span>
              <div className="home-step-pic">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="home-step-sheet" src={FINISHED_SHEET} alt="A finished A5 sticker sheet" />
              </div>
              <h3>See the sheet</h3>
              <p>The preview on this page is free. The AI proof is made after you pay. One redo is free.</p>
            </li>
            <li>
              <span className="num">4</span>
              <div className="home-step-pic">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="home-step-sheet" src={FINISHED_SHEET} alt="The printed A5 sheet" />
              </div>
              <p className="home-step-price">$19.99</p>
              <h3>Order the A5 sheet</h3>
              <p>We print it and ship it in the US. Shipping is free. A person checks the sheet before it prints.</p>
            </li>
          </ol>
        </div>
      </section>

      <section className="band">
        <div className="container stack-lg">
          <h2>What the sheet includes</h2>
          <ul className="home-points">
            <li>Several photos on one sheet</li>
            <li>Nine looks, including keeping the photo</li>
            <li>A5 kiss-cut</li>
            <li>Free preview</li>
            <li>AI proof after payment</li>
            <li>One free redo</li>
            <li>A person checks the sheet before it prints</li>
            <li>$19.99, with free shipping in the US</li>
          </ul>
          <ul className="home-looks">
            <li>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/styles/photo.webp" alt="" />
              <span>Original</span>
            </li>
            {STICKER_STYLES.map((id) => (
              <li key={id}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/styles/${id}.webp`} alt="" />
                <span>{STYLE_LABELS[id]}</span>
              </li>
            ))}
          </ul>
          <p>
            <Link href="/order-sheet" className="btn btn-primary">
              Order a sheet
            </Link>
          </p>
        </div>
      </section>
    </>
  );
}

async function HomeEditor({ searchParams }: { searchParams: HomeSearch }) {
  const params = await searchParams;
  const sheetParam = params.sheet;
  const sheetId = typeof sheetParam === "string" ? sheetParam : null;
  return (
    <StickerCreator
      initialSheetId={sheetId}
      packNote={packNoteFromQuery(params.pack)}
      printed={printedFlowEnabled()}
    />
  );
}
