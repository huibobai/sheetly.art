import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PrintedReturn } from "@/components/PrintedReturn";
import { printedFlowEnabled } from "@/lib/printed-test/gate";

export const instant = false;

export const metadata = {
  title: "Your sheet · sheetly.art",
  robots: { index: false, follow: false },
};

export default async function OrderSheetReturnPage() {
  await connection();
  if (!printedFlowEnabled()) {
    notFound();
  }
  return (
    <Suspense fallback={null}>
      <PrintedReturn customer />
    </Suspense>
  );
}
