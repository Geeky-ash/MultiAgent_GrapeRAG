import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Adaptive GraphRAG | Document workspace",
  description: "Explore PDF passages, inspect relationships and review the evidence behind each answer.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
