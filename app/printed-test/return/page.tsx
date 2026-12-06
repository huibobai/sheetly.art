import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { PrintedReturn } from "@/components/PrintedReturn";
import { printedTestEnabled } from "@/lib/printed-test/gate";

export const metadata: Metadata = {
  title: "Sandbox payment · sheetly.art",
  robots: { index: false, follow: false },
};

export default function PrintedReturnPage() {
  return (
    <Suspense fallback={<p className="container printed-test">Checking the sandbox payment…</p>}>
      <ReturnGate />
    </Suspense>
  );
}

async function ReturnGate() {
  await connection();
  if (!printedTestEnabled()) {
    notFound();
  }
  return <PrintedReturn />;
}
