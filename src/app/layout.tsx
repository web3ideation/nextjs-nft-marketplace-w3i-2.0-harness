// app/layout.tsx
import type { Metadata } from "next";
import React from "react";
import localFont from "next/font/local";
import { ClientLayout } from "@/components";
import "./globals.css";
import "@/lib/globals";

// Schriften liegen selbst gehostet in src/app/fonts/ (Herkunft und Lizenz:
// src/app/fonts/README.md). next/font/google lädt beim Build von
// fonts.googleapis.com und hat CI-Builds auf main sporadisch abbrechen lassen;
// next/font/local macht den Build netzunabhängig. Gewichte und CSS-Variablen
// entsprechen exakt der früheren Google-Fonts-Konfiguration.
const poppins = localFont({
  src: [
    { path: "./fonts/poppins-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/poppins-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/poppins-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  variable: "--font-poppins",
});

const roboto = localFont({
  src: [
    { path: "./fonts/roboto-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/roboto-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/roboto-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  variable: "--font-roboto",
});

const inter = localFont({
  src: [
    { path: "./fonts/inter-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/inter-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/inter-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  display: "swap",
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "W3I Marketplace v2.0",
  description: "A decentralized marketplace for Utility NFTs services.",
  robots: { index: false, follow: false },
  metadataBase: new URL("https://hoffmann-niklas.de"),
  icons: [{ rel: "icon", url: "/media/only-lightbulb-favicone.ico" }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${poppins.variable} ${roboto.variable} ${inter.variable} bg-primary font-primary`}>
        <ClientLayout>
          {children}
        </ClientLayout>
      </body>
    </html>
  );
}
