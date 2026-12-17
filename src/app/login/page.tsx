import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Вход" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getSession()) redirect("/");
  const { next } = await searchParams;
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div style={{ background: "var(--sidebar)", borderRadius: 16, padding: "18px 0", display: "flex", justifyContent: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo.svg" alt="Велибери" style={{ width: 156, height: "auto" }} />
        </div>
        <h1 className="h2" style={{ fontSize: 22 }}>Вход в CRM</h1>
        <LoginForm next={next ?? "/"} />
      </div>
    </div>
  );
}
