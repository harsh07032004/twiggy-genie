import type { Metadata, Viewport } from "next";
import { Baloo_2, Mukta, Spline_Sans_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

// Baloo 2 and Mukta are both by Ek Type in Mumbai, and both cover Devanagari.
const display = Baloo_2({ subsets: ["latin", "devanagari"], weight: ["600", "700"], variable: "--display" });
const body = Mukta({ subsets: ["latin", "devanagari"], weight: ["400", "600"], variable: "--body" });
const mono = Spline_Sans_Mono({ subsets: ["latin", "latin-ext"], weight: ["400", "600"], variable: "--mono" });

export const metadata: Metadata = { title: "Twiggy Genie", description: "Order food by asking. Your diet, allergies and budget are checked on every dish." };
export const viewport: Viewport = { themeColor: "#0b4d33", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
