import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import PwaRegister from "@/components/PwaRegister";
import "./globals.css";
import "./phase3.css";
import "./stories.css";
import "./brand.css";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "UMAIR_FX — MEXC Futures Signals",
  description: "UMAIR_FX — Live MEXC Futures Signals & Analytics",
  applicationName: "UMAIR_FX",
  openGraph: {
    title: "UMAIR_FX — MEXC Futures Signals",
    description: "UMAIR_FX — Live MEXC Futures Signals & Analytics",
    siteName: "UMAIR_FX",
    type: "website",
  },
  appleWebApp: {
    capable: true,
    title: "UMAIR_FX",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#0b0e11",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable} h-full antialiased`}>
      <body className="min-h-full">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
