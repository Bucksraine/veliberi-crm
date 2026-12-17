import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { isDemo } from "@/lib/demo";
import "leaflet/dist/leaflet.css";
import "./app.css";

export const metadata: Metadata = {
  title: { absolute: "Велибери", template: "%s · Велибери" },
  description: "Аренда электровелосипедов для курьеров",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Велибери", statusBarStyle: "black-translucent" },
  icons: { icon: "/brand/icon-192.png", apple: "/brand/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#0C0E0C",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const dynamic = "force-dynamic";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  if (!isDemo()) notFound();
  return <div className="m-shell">{children}</div>;
}
