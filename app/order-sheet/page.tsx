import { connection } from "next/server";
import { notFound } from "next/navigation";
import { PrintedTestFlow } from "@/components/PrintedTestFlow";
import { printedFlowEnabled } from "@/lib/printed-test/gate";

export const instant = false;

export const metadata = {
  title: "Order a sheet · sheetly.art",
  robots: { index: false, follow: false },
};

export default async function OrderSheetPage() {
  await connection();
  if (!printedFlowEnabled()) {
    notFound();
  }
  return <PrintedTestFlow customer />;
}
