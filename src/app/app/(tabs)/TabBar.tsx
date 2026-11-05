"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bike, CreditCard, History, House, UserRound } from "lucide-react";

const ICONS = { home: House, pay: CreditCard, history: History, bikes: Bike, profile: UserRound };

export type Tab = { href: string; label: string; icon: keyof typeof ICONS; badge?: boolean };

export function TabBar({ tabs }: { tabs: Tab[] }) {
  const path = usePathname();
  return (
    <nav className="m-tabbar" aria-label="Разделы">
      {tabs.map((t) => {
        const Icon = ICONS[t.icon];
        const active = t.href === "/app" ? path === "/app" : path.startsWith(t.href);
        return (
          <Link key={t.href} href={t.href} className="m-tab" aria-current={active ? "page" : undefined}>
            <Icon size={23} strokeWidth={2} aria-hidden />
            {t.label}
            {t.badge && <span className="badge" aria-label="Есть долг" />}
          </Link>
        );
      })}
    </nav>
  );
}
