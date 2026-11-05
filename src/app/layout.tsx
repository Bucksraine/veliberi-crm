import type { Metadata } from "next";
import { Inter, PT_Serif } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin", "cyrillic"], weight: ["400", "500", "600", "700", "800"], variable: "--font-inter" });
const ptSerif = PT_Serif({ subsets: ["latin", "cyrillic"], weight: ["400", "700"], variable: "--font-pt-serif" });

export const metadata: Metadata = {
  title: { default: "Велибери CRM", template: "%s · Велибери CRM" },
  description: "CRM проката электровелосипедов Велибери",
  icons: { icon: "/brand/logo.svg" },
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: скрипт заставки приложения добавляет класс к <html> до гидрации.
    <html lang="ru" className={`${inter.variable} ${ptSerif.variable}`} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
