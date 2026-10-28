"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bike, Search, UserRound } from "lucide-react";

type Result = {
  clients: { id: number; name: string; phone: string; bike: string | null }[];
  bikes: { code: string; status: string; client: string | null }[];
};

const STATUS = { RENTED: "в аренде", STOCK: "на складе", SERVICE: "в ремонте" } as Record<string, string>;

export function GlobalSearch() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Result | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (q.trim().length < 2) {
      setRes(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        if (r.ok) {
          setRes(await r.json());
          setActive(0);
        }
      } catch {
        /* запрос отменён — пользователь печатает дальше */
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  const items = [
    ...(res?.clients.map((c) => ({ href: `/clients/${c.id}`, key: `c${c.id}` })) ?? []),
    ...(res?.bikes.map((b) => ({ href: `/bikes/${b.code}`, key: `b${b.code}` })) ?? []),
  ];
  const go = (href: string) => {
    setOpen(false);
    setQ("");
    router.push(href);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && items[active]) {
      e.preventDefault();
      go(items[active].href);
    } else if (e.key === "Escape") {
      setOpen(false);
      input.current?.blur();
    }
  };

  let idx = -1;
  return (
    <div className="search" style={{ flex: "1 1 320px" }}>
      <label htmlFor="global-search" className="sr-only">Поиск</label>
      <Search size={18} aria-hidden />
      <input
        ref={input}
        id="global-search"
        type="search"
        className="input"
        placeholder="Клиент, телефон, номер велосипеда…"
        autoComplete="off"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
        style={{ paddingRight: 64 }}
        role="combobox"
        aria-expanded={open && !!res}
        aria-controls="global-search-list"
      />
      <span className="kbd" aria-hidden>{isMac ? "⌘K" : "Ctrl K"}</span>
      {open && res && (
        <div className="popover" id="global-search-list" role="listbox" style={{ left: 0, right: 0 }}>
          {!items.length && <div className="empty" style={{ padding: 16 }}>Ничего не найдено</div>}
          {res.clients.length > 0 && <div className="group">Клиенты</div>}
          {res.clients.map((c) => {
            idx++;
            const i = idx;
            return (
              <a key={c.id} href={`/clients/${c.id}`} className="item" role="option" aria-selected={i === active}
                onMouseDown={(e) => { e.preventDefault(); go(`/clients/${c.id}`); }}>
                <UserRound size={16} aria-hidden />
                <span>{c.name}<small>{c.phone}{c.bike ? ` · ${c.bike}` : ""}</small></span>
              </a>
            );
          })}
          {res.bikes.length > 0 && <div className="group">Велосипеды</div>}
          {res.bikes.map((b) => {
            idx++;
            const i = idx;
            return (
              <a key={b.code} href={`/bikes/${b.code}`} className="item" role="option" aria-selected={i === active}
                onMouseDown={(e) => { e.preventDefault(); go(`/bikes/${b.code}`); }}>
                <Bike size={16} aria-hidden />
                <span>{b.code}<small>{b.client ?? STATUS[b.status] ?? b.status}</small></span>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
