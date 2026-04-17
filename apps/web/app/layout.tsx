import type { Metadata } from "next";
import { IBM_Plex_Mono, Space_Grotesk } from "next/font/google";
import Link from "next/link";

import "./globals.css";

const headingFont = Space_Grotesk({
  subsets: ["latin"],
  weight: ["500", "700"],
  variable: "--font-heading",
});

const monoFont = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "AI Cost Guard",
  description: "Stop leaked keys and abusive users from draining your LLM budget.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${headingFont.variable} ${monoFont.variable}`}>
        <div className="app-shell">
          <header className="topbar">
            <div className="brand">
              <span className="brand-dot" />
              <div>
                <p className="brand-title">AI Cost Guard</p>
                <p className="brand-subtitle">Revenue-first hard cap proxy</p>
              </div>
            </div>

            <nav className="topnav">
              <Link href="/">Dashboard</Link>
              <Link href="/quickstart">Quickstart</Link>
            </nav>
          </header>

          <main className="page-content">{children}</main>
        </div>
      </body>
    </html>
  );
}
