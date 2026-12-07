import type { Metadata } from "next";
import { Suspense } from "react";
import { Fredoka, Geist } from "next/font/google";
import { connection } from "next/server";
import { Analytics } from "@vercel/analytics/next";
import { AuthProvider } from "@/components/AuthProvider";
import { ExitPopup } from "@/components/ExitPopup";
import { Header } from "@/components/Header";
import { PrelaunchBanner } from "@/components/PrelaunchBanner";
import { SiteFooter } from "@/components/SiteFooter";
import { siteOrigin } from "@/lib/launch";
import { isPopupEnabled } from "@/lib/popup";
import "./globals.css";

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
});

const display = Fredoka({
  variable: "--font-fredoka",
  subsets: ["latin"],
  weight: "700",
});

async function PopupGate() {
  await connection();
  return <ExitPopup enabled={isPopupEnabled(process.env)} />;
}

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  // "./" resolves against the current page, so each URL canonicals to itself on metadataBase.
  alternates: { canonical: "./" },
  title: "sheetly.art · Turn any photo into a sticker sheet",
  description: "Add a picture, pick a look, and watch your sticker sheet come together. Print it at home.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geist.variable} ${display.variable} h-full antialiased`}>
      <head>
        {/* Styled stickers come back from fal's CDN; open the connection early. */}
        <link rel="preconnect" href="https://v3.fal.media" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://fal.media" />
      </head>
      <body>
        <AuthProvider>
          <PrelaunchBanner />
          <Header />
          <main>{children}</main>
          <SiteFooter />
          <Suspense fallback={null}>
            <PopupGate />
          </Suspense>
        </AuthProvider>
        <Analytics />
      </body>
    </html>
  );
}
