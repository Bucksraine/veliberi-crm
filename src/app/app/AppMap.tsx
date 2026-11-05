"use client";

import { useEffect, useRef } from "react";
import { LocateFixed } from "lucide-react";
import type { Map as LMap } from "leaflet";

export type AppMarker = {
  lat: number;
  lng: number;
  label: string;
  kind: "point" | "point-soon" | "bike" | "bike-debt" | "bike-locked";
  href?: string;
};

const COLOR = { point: "#5CC85A", "point-soon": "#6F786F", bike: "#5CC85A", "bike-debt": "#FFB547", "bike-locked": "#FF5A47" };
// lucide «bike» и «map-pin» — как в CRM
const BIKE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>';
const LOCK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
const PIN = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0a0c0a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Карта Москвы (OpenStreetMap). Leaflet грузится только в браузере. */
export function AppMap({ markers, tall, fitAll = true, className = "" }: { markers: AppMarker[]; tall?: boolean; fitAll?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LMap | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !box.current || map.current) return;
      const m = L.map(box.current, { zoomControl: false, attributionControl: true }).setView([55.7558, 37.6173], 11);
      map.current = m;
      // OpenStreetMap, затемнённая фильтром (.m-map .leaflet-tile-pane). Для боевого запуска — ключ Яндекс Карт или MapTiler.
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "© OpenStreetMap",
      }).addTo(m);
      const bounds: [number, number][] = [];
      for (const mk of markers) {
        const icon = L.divIcon({
          className: "",
          iconSize: [0, 0],
          html: `<div class="m-pin" style="transform:translate(-50%,-100%)"><div class="b"><span class="i" style="background:${COLOR[mk.kind]}">${
            mk.kind === "point" || mk.kind === "point-soon" ? PIN : mk.kind === "bike-locked" ? LOCK : BIKE
          }</span>${esc(mk.label)}</div><span class="t"></span></div>`,
        });
        const marker = L.marker([mk.lat, mk.lng], { icon }).addTo(m);
        if (mk.href) marker.on("click", () => (window.location.href = mk.href!));
        bounds.push([mk.lat, mk.lng]);
      }
      if (fitAll && bounds.length > 1) m.fitBounds(bounds, { padding: [48, 48], maxZoom: 14 });
      else if (bounds.length === 1) m.setView(bounds[0], 15);
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, [markers, fitAll]);

  const locate = async () => {
    const L = (await import("leaflet")).default;
    navigator.geolocation?.getCurrentPosition(
      (p) => {
        const m = map.current;
        if (!m) return;
        const ll: [number, number] = [p.coords.latitude, p.coords.longitude];
        L.marker(ll, { icon: L.divIcon({ className: "", iconSize: [18, 18], html: '<div class="m-me"></div>' }) }).addTo(m);
        m.setView(ll, 13);
      },
      () => undefined,
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  return (
    <div className={`m-map${tall ? " tall" : ""} ${className}`}>
      <div ref={box} style={{ position: "absolute", inset: 0 }} />
      <button type="button" className="m-fab m-locate" onClick={locate} aria-label="Где я">
        <LocateFixed size={20} aria-hidden />
      </button>
    </div>
  );
}
