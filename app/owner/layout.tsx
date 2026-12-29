import type { Metadata } from "next";
import { BRAND_TITLE } from "@/lib/offer";

export const metadata: Metadata = {
  title: `Owner | ${BRAND_TITLE}`,
  robots: { index: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
