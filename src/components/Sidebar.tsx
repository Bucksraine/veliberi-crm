"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bike, CreditCard, FileText, LayoutGrid, LogOut, Send, Users } from "lucide-react";
import { logout } from "@/app/login/actions";
import { WAREHOUSE } from "@/lib/geo";

const NAV = [
  { href: "/", label: "Обзор", icon: LayoutGrid, match: (p: string) => p === "/" },
  { href: "/clients", label: "Клиенты", icon: Users, match: (p: string) => p.startsWith("/clients") },
  { href: "/contracts", label: "Договоры", icon: FileText, match: (p: string) => p.startsWith("/contracts") },
  { href: "/bikes", label: "Велосипеды и GPS", icon: Bike, match: (p: string) => p.startsWith("/bikes") },
  { href: "/payments", label: "Оплаты", icon: CreditCard, match: (p: string) => p.startsWith("/payments") },
  { href: "/bot", label: "Telegram-бот", icon: Send, match: (p: string) => p.startsWith("/bot") },
];

export function Sidebar({ userName, reducedRelease = false }: { userName: string; reducedRelease?: boolean }) {
  const path = usePathname();
  return (
    <nav aria-label="Разделы" className="sidebar">
      <Link href="/" className="sidebar-logo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo.svg" alt="Велибери" />
      </Link>
      {NAV.filter(({ href }) => !reducedRelease || href !== "/bot").map(({ href, label, icon: Icon, match }) => (
        <Link key={href} href={href} className="nav-item" aria-current={match(path) ? "page" : undefined}>
          <Icon size={18} strokeWidth={2} aria-hidden />
          {label}
        </Link>
      ))}
      <div className="sidebar-user">
        <div className="avatar">{userName.charAt(0).toUpperCase() || "А"}</div>
        <div className="who">
          <b>{userName}</b>
          <span>Склад · {WAREHOUSE.address}</span>
        </div>
        <form action={logout}>
          <button className="logout" aria-label="Выйти" title="Выйти">
            <LogOut size={16} aria-hidden />
          </button>
        </form>
      </div>
    </nav>
  );
}
