import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GlassBox — Intelligence you can inspect",
  description:
    "A document intelligence workspace where every answer has evidence, every retrieval can be inspected, and every claim can be evaluated.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#08090B] font-sans text-[#F5F5F5] antialiased selection:bg-[#FF7138]/25 selection:text-[#F5F5F5]">
        <div
          aria-hidden="true"
          className="gb-ambient-backdrop pointer-events-none fixed inset-0 z-0"
        />
        <div
          aria-hidden="true"
          className="paper-grain pointer-events-none fixed inset-0 z-50"
        />
        <div className="relative z-10">{children}</div>
      </body>
    </html>
  );
}
