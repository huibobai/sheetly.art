import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { OpeningSoon } from "@/components/OpeningSoon";
import { PrintedHome } from "@/components/PrintedHome";
import { StickerCreator } from "@/components/StickerCreator";
import { UploadLink } from "@/components/UploadLink";
import { packNoteFromQuery } from "@/lib/pack-copy";
import { isPrelaunch } from "@/lib/launch";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { siteCopy } from "@/lib/site-copy";

export const instant = false;

export default async function Home({ searchParams }: PageProps<"/">) {
  await connection();
  const copy = siteCopy();
  if (copy.printed) {
    return <PrintedHome searchParams={searchParams} />;
  }
  return (
    <>
      <section className="hero">
        <div className="container stage-grid">
          <div className="stage-copy">
            <h1>Your photo, now a sticker sheet</h1>
            <p className="lead">{copy.heroLead}</p>
            <UploadLink />
          </div>
          <Suspense fallback={<p className="muted">Getting the scissors out…</p>}>
            <HomeEditor searchParams={searchParams} />
          </Suspense>
        </div>
      </section>

      <section className="band band-steps reveal">
        <div className="container">
          <div className="section-head">
            <h2>Three moves, then a sheet</h2>
            <p className="lead">The same sheet you are already looking at.</p>
          </div>
          <ol className="steps">
            <li>
              <span className="num">1</span>
              <h3>Add a picture</h3>
              <p>One photo or a bunch. Drop it on the sheet.</p>
            </li>
            <li>
              <span className="num">2</span>
              <h3>Pick a look</h3>
              <p>Tap a style and watch that photo change.</p>
            </li>
            <li>
              <span className="num">3</span>
              <h3>{copy.step3Title}</h3>
              <p>{copy.step3Body}</p>
            </li>
          </ol>
        </div>
      </section>

      <section className="band band-print reveal">
        <div className="container stack-lg">
          <h2>{copy.printHeading}</h2>
          <p>{copy.printBody}</p>
          <p className="statement">{copy.printStatement}</p>
          <Suspense fallback={null}>
            <PrintedTestLink />
          </Suspense>
        </div>
      </section>

      {isPrelaunch() && !copy.printed ? <OpeningSoon source="homepage" /> : null}

      <section className="band band-close">
        <div className="container stack">
          <h2>Start on the sheet</h2>
          <p>The generator is already open on this page.</p>
          <Link href="#upload" className="btn btn-ghost">
            Back to the sheet
          </Link>
        </div>
      </section>
    </>
  );
}

async function PrintedTestLink() {
  await connection();
  if (!printedFlowEnabled()) {
    return null;
  }
  return (
    <p>
      <Link href="/order-sheet">Order a sheet</Link>
    </p>
  );
}

async function HomeEditor({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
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
