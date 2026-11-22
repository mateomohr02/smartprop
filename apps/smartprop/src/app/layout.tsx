import type { Metadata } from "next";
import "./globals.css";
import { DeferredFonts } from "@/components/deferred-fonts";
import { buildRootMetadata } from "./metadata";

export const metadata: Metadata = buildRootMetadata(process.env.VERCEL_ENV);

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className="min-h-screen antialiased">
        {children}
        <DeferredFonts />
      </body>
    </html>
  );
}
