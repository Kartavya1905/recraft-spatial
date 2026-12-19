import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "ReCraft Spatial - From Waste to Reality",
  description:
    "Turn household waste into buildable, room-fitted products: detection, safety checks, parametric 3D design, AR placement and verified local disposal guidance.",
};

export const viewport: Viewport = { themeColor: "#2f6b4f", width: "device-width", initialScale: 1 };

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
      <rect x="3" y="12" width="12" height="16" rx="2" fill="#b98d5a" />
      <rect x="17" y="6" width="12" height="22" rx="6" fill="#2f6b4f" />
      <path d="M9 12 L9 7 L14 7" stroke="#1d211c" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-paper/85 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
            <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
              <Logo />
              <span>ReCraft Spatial</span>
            </Link>
            <nav className="flex items-center gap-1 text-sm" aria-label="Main">
              <Link href="/studio" className="btn-ghost">Studio</Link>
              <Link href="/evaluation" className="btn-ghost">Evaluation</Link>
            </nav>
          </div>
        </header>
        <main className="flex-1">{children}</main>
        <footer className="border-t border-line py-6 text-center text-xs text-muted">
          ReCraft Spatial · Reuse first, recycle second. Designs are non-load-bearing; follow the safety notes.
        </footer>
      </body>
    </html>
  );
}
