import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Nunito, Roboto, Share_Tech_Mono } from "next/font/google";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NO_FLASH_SCRIPT } from "@/lib/appearance";
import "./globals.css";

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
});

const shareTech = Share_Tech_Mono({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-share-tech",
});

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const nunito = Nunito({ subsets: ["latin"], variable: "--font-nunito" });
const roboto = Roboto({ weight: ["400", "500", "700"], subsets: ["latin"], variable: "--font-roboto" });

export const metadata: Metadata = {
  title: "AgenticRoom",
  description: "A free local canvas for running your coding agents side by side.",
  applicationName: "AgenticRoom",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon-192.png", apple: "/icon-192.png" },
  appleWebApp: { capable: true, title: "AgenticRoom", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#07140f",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="phosphor" data-mode="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: NO_FLASH_SCRIPT }} />
      </head>
      <body className={`${jetbrains.variable} ${shareTech.variable} ${inter.variable} ${nunito.variable} ${roboto.variable} antialiased`}>
        <TooltipProvider>{children}</TooltipProvider>
      </body>
    </html>
  );
}
