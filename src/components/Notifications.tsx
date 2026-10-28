"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";

export type Notice = { id: string; href: string; title: string; text: string; tone: "red" | "amber" | "green" };

const DOT = { red: "#C4321F", amber: "#8A4B05", green: "#2FA24A" };

export function Notifications({ items }: { items: Notice[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button type="button" className="icon-btn" aria-label={`Уведомления${items.length ? `: ${items.length}` : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Bell size={20} strokeWidth={2} aria-hidden />
        {items.length > 0 && <span className="dot" />}
      </button>
      {open && (
        <div className="popover" style={{ right: 0, width: 360 }}>
          <div className="group">Уведомления</div>
          {!items.length && <div className="empty" style={{ padding: 16 }}>Всё спокойно</div>}
          {items.map((n) => (
            <Link key={n.id} href={n.href} className="item" onClick={() => setOpen(false)} style={{ alignItems: "flex-start" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: DOT[n.tone], marginTop: 6, flex: "0 0 auto" }} />
              <span>
                {n.title}
                <small>{n.text}</small>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
