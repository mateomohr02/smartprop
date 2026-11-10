import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getPublicEnv } from "@/config/env";
import { buildRootMetadata } from "@/lib/seo/metadata";
import "./globals.css";

export function generateMetadata(): Metadata {
  return buildRootMetadata(getPublicEnv());
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-AR">
      <body className="bg-background text-foreground min-h-screen antialiased">{children}</body>
    </html>
  );
}
