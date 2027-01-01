import type { Metadata } from "next";
import { Archivo } from "next/font/google";
import { BRAND_TITLE } from "@/lib/offer";
import "./globals.css";

const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin"],
  axes: ["wdth"],
});

export const metadata: Metadata = {
  title: `${BRAND_TITLE}: AI agents build your landing page`,
  description: "A digital agency run by AI agents. Tell us about your landing page and we scope, build and check it.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${archivo.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
