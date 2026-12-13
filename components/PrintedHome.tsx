import { Suspense } from "react";
import { StickerCreator } from "@/components/StickerCreator";
import { UploadLink } from "@/components/UploadLink";
import { packNoteFromQuery } from "@/lib/pack-copy";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { siteCopy } from "@/lib/site-copy";
import { STICKER_STYLES, STYLE_LABELS } from "@/lib/sticker-styles";

/**
 * Person photo: Pexels photo 3785843 by Andrea Piacquadio.
 * Pexels License, commercial use allowed.
 * https://www.pexels.com/photo/photo-of-woman-smiling-3785843/
 * The pet photo is the Original look already in this repo.
 */
const PERSON = "/home/person.webp";
const PET = "/styles/photo.webp";
const FINISHED_SHEET = "/home/sheet.webp";
const PET_SHEET = "/home/sheet-pet.webp";
const LOOK_ART: Partial<Record<(typeof STICKER_STYLES)[number], string>> = {
  cartoon: "/home/pet-cartoon.webp",
  watercolor: "/home/pet-watercolor.webp",
  "pixel-art": "/home/pet-pixel-art.webp",
};

type HomeSearch = Promise<{ [key: string]: string | string[] | undefined }>;

/** Printed homepage. Production keeps the print-at-home page while the launch switch is off. */
export function PrintedHome({ searchParams }: { searchParams: HomeSearch }) {
  const copy = siteCopy();
  return (
    <>
      <section className="hero home-hero">
        <div className="container home-intro">
          <div className="stage-copy home-copy">
            <h1>Your photo, now a sticker sheet</h1>
            <p className="lead">{copy.heroLead}</p>
            <p className="home-price">$19.99. Free shipping in the US.</p>
            <UploadLink />
          </div>
          <figure className="home-transform">
            <div className="home-sources">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={PERSON} alt="A person" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={PET} alt="A cat" />
            </div>
            <span className="home-arrow" aria-hidden="true">
              <svg viewBox="0 0 48 24" width="48" height="24">
                <path d="M2 12h40M32 4l10 8-10 8" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </span>
            <div className="home-sheets">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="home-sheet" src={FINISHED_SHEET} alt="An A5 sheet of that person, kiss-cut" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="home-sheet" src={PET_SHEET} alt="An A5 sheet of that cat, kiss-cut" />
            </div>
            <figcaption>The same photos, kept as they are, on an A5 kiss-cut sheet.</figcaption>
          </figure>
        </div>
      </section>

      <section className="band band-steps">
        <div className="container">
          <div className="section-head">
            <h2>How it works</h2>
            <p className="lead">Upload photos, pick a look, then preview and order.</p>
          </div>
          <ol className="steps home-steps">
            <li>
              <span className="num">1</span>
              <div className="home-step-pic">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={PERSON} alt="" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={PET} alt="" />
              </div>
              <h3>Upload photos</h3>
              <p>One photo or several on the same sheet. People, pets, and everyday things.</p>
            </li>
            <li>
              <span className="num">2</span>
              <div className="home-step-pic">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={LOOK_ART.cartoon} alt="" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={LOOK_ART.watercolor} alt="" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={LOOK_ART["pixel-art"]} alt="" />
              </div>
              <h3>Pick a look</h3>
              <p>Nine looks. One keeps the photo. The AI proof is made after you pay. One redo is free.</p>
            </li>
            <li>
              <span className="num">3</span>
              <div className="home-step-pic">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="home-step-sheet" src={FINISHED_SHEET} alt="A finished A5 sticker sheet" />
              </div>
              <h3>Order the A5 sheet</h3>
              <p>$19.99. Free shipping in the US. The preview here is free. A person checks the sheet before it prints.</p>
            </li>
          </ol>
        </div>
      </section>

      <section className="home-editor">
        <div className="container stage-grid">
          <Suspense fallback={<p className="muted">Getting the scissors out…</p>}>
            <HomeEditor searchParams={searchParams} />
          </Suspense>
        </div>
      </section>

      <section className="band">
        <div className="container stack-lg">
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
              <img src={PET} alt="" />
              <span>Original</span>
            </li>
            {STICKER_STYLES.map((id) => (
              <li key={id}>
                {LOOK_ART[id] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={LOOK_ART[id]} alt="" />
                ) : null}
                <span>{STYLE_LABELS[id]}</span>
              </li>
            ))}
          </ul>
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
      samplePhotos={{ photo: PET, ...LOOK_ART }}
      demoPreview={
        <div className="demo-sheet home-editor-preview">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={FINISHED_SHEET} alt="" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={PET_SHEET} alt="" />
        </div>
      }
    />
  );
}
