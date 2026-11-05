"use client";

import { useEffect } from "react";

/** Снимает заставку после анимации и запоминает, что её уже показали в этом запуске. */
export function SplashController({ storageKey }: { storageKey: string }) {
  useEffect(() => {
    const root = document.documentElement;
    if (!root.classList.contains("vb-splash")) return;
    try {
      sessionStorage.setItem(storageKey, "1");
    } catch {
      /* приватный режим — просто покажем заставку */
    }
    const t = setTimeout(() => root.classList.remove("vb-splash"), 2300);
    return () => clearTimeout(t);
  }, [storageKey]);
  return null;
}
