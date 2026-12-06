import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { PrintedTestFlow } from "@/components/PrintedTestFlow";
import { printedTestEnabled } from "@/lib/printed-test/gate";

export const metadata: Metadata = {
  title: "Printed sheet test · sheetly.art",
  robots: { index: false, follow: false },
};

export default function PrintedTestPage() {
  return (
    <Suspense fallback={<p className="container printed-test">Opening the printed sheet test…</p>}>
      <PrintedGate />
    </Suspense>
  );
}

async function PrintedGate() {
  await connection();
  if (!printedTestEnabled()) {
    notFound();
  }
  return <PrintedTestFlow />;
}
