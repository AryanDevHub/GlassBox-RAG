import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GlassBox RAG — Human-Centered Retrieval & Rerank Inspector",
  description:
    "Editorial retrieval & rerank inspector for Gemini embeddings, Pinecone vector search, and Cohere Rerank v3.5.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#09090B] font-sans text-[#FAFAFA] antialiased selection:bg-[#F59E0B]/20 selection:text-[#FAFAFA]">
        <div
          aria-hidden="true"
          className="paper-grain pointer-events-none fixed inset-0 z-50"
        />
        {children}
      </body>
    </html>
  );
}
