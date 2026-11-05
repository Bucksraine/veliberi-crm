import type { Metadata } from "next";
import { isDemo } from "@/lib/demo";
import { LoginFlow } from "./LoginFlow";

export const metadata: Metadata = { title: "Вход" };

export default function AppLoginPage() {
  return (
    <div className="m-page no-tabs" style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ flex: "1 0 auto", minHeight: 240, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, padding: "calc(24px + env(safe-area-inset-top)) 24px 24px" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo.svg" alt="Велибери" style={{ width: 200, height: "auto" }} />
        <span style={{ color: "var(--a-text-2)", fontSize: 15, textAlign: "center" }}>Аренда электровелосипедов для курьеров</span>
      </div>
      <div style={{ background: "var(--a-surface)", borderRadius: "28px 28px 0 0", padding: "26px 20px calc(24px + env(safe-area-inset-bottom))" }}>
        <LoginFlow demo={isDemo()} />
      </div>
    </div>
  );
}
