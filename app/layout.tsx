import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Weekwise | Your weekly shop task, handled",
  description: "A transparent AI agent for competitor research, CSV reporting, and approved sandbox actions.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
