"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Search } from "lucide-react";

/** Поле поиска, которое пишет запрос в ?q= — фильтрация происходит на сервере. */
export function SearchInput({ placeholder, id = "q" }: { placeholder: string; id?: string }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(params.get("q") ?? "");
  const [, start] = useTransition();

  useEffect(() => {
    const t = setTimeout(() => {
      const next = new URLSearchParams(params.toString());
      if (value.trim()) next.set("q", value.trim());
      else next.delete("q");
      if (next.toString() !== params.toString()) start(() => router.replace(`${path}?${next}`, { scroll: false }));
    }, 250);
    return () => clearTimeout(t);
  }, [value, params, path, router]);

  return (
    <div className="search">
      <label htmlFor={id} className="sr-only">{placeholder}</label>
      <Search size={18} aria-hidden />
      <input id={id} type="search" className="input" placeholder={placeholder} value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
    </div>
  );
}
