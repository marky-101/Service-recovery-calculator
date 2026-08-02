import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Service recovery assessment | Simple RTO and RPO calculator",
  description: "A simple, private decision-support tool for NHS service continuity planning.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  );
}
