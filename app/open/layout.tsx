import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Open your job | The agentcy",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
