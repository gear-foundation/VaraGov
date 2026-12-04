import type { Metadata } from "next";
import { connection } from "next/server";
import { TreasurySimulation } from "@/components/TreasurySimulation";
import { browserRpc, devPreviewEnabled } from "@/lib/server/rpc-config";
import { simulationEnabled } from "@/lib/server/treasury-simulation-auth";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { Header } from "@/components/Header";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://opengov.vara.network"),
  title: {
    default: "VaraGov",
    template: "%s | VaraGov",
  },
  description: "OpenGov governance interface for Vara Network",
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: "VaraGov",
    title: "VaraGov",
    description: "Open governance for Vara Network",
  },
  twitter: {
    card: "summary_large_image",
    title: "VaraGov",
    description: "Open governance for Vara Network",
  },
};

const themeInit = `try{if(localStorage.theme==="dark")document.documentElement.classList.add("dark")}catch(e){}`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const simulation = simulationEnabled();
  const devPreview = devPreviewEnabled();
  if (simulation || devPreview) await connection();
  const rpc = simulation ? undefined : browserRpc();
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
        <div className="scene" aria-hidden />
        <Providers simulation={simulation} rpc={rpc}>
          <Header simulation={simulation} />
          <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
            {devPreview && !simulation && <p className="mb-4 text-sm font-medium text-warn">Vara dev network · on-chain test data</p>}
            {simulation ? <TreasurySimulation>{children}</TreasurySimulation> : children}
          </main>
        </Providers>
      </body>
    </html>
  );
}
