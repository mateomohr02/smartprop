import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "SmartProp", template: "%s | SmartProp" },
  description: "El sitio web y el panel de gestion para tu inmobiliaria.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
