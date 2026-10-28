"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Bike } from "lucide-react";

export type MapPin = {
  code: string;
  left: number; // % от ширины подложки
  top: number; // % от высоты
  kind: "rent" | "stock" | "debt";
  title: string; // для плашки снизу: «VB-031 · Алишер К.»
  subtitle: string;
  caption?: string; // вторая строка в самом пине («GPS · 2 мин назад»)
  label?: string; // текст пина вместо кода («VB-031 сейчас»)
};

type Props = {
  pins: MapPin[];
  warehouse: { left: number; top: number; label: string; below?: boolean };
  route?: { points: { x: number; y: number }[]; start?: { x: number; y: number } };
  initialSelected?: string;
  showCard?: boolean;
  alt: string;
};

const COLORS = { rent: "#2FA24A", stock: "#6B746C", debt: "#C4321F" } as const;
const MIN_Z = 1;
const MAX_Z = 4;

export function ParkMap({ pins, warehouse, route, initialSelected, showCard = true, alt }: Props) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState(1);
  const [t, setT] = useState({ x: 0, y: 0 });
  const [selected, setSelected] = useState(initialSelected);
  const drag = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);

  const clamp = useCallback((x: number, y: number, zoom: number) => {
    const el = box.current;
    if (!el) return { x, y };
    const w = el.clientWidth;
    const h = el.clientHeight;
    return { x: Math.min(0, Math.max(w - w * zoom, x)), y: Math.min(0, Math.max(h - h * zoom, y)) };
  }, []);

  const zoomTo = (next: number, cx?: number, cy?: number) => {
    const el = box.current;
    if (!el) return;
    const z2 = Math.min(MAX_Z, Math.max(MIN_Z, next));
    const px = cx ?? el.clientWidth / 2;
    const py = cy ?? el.clientHeight / 2;
    const nx = px - ((px - t.x) * z2) / z;
    const ny = py - ((py - t.y) * z2) / z;
    setZ(z2);
    setT(clamp(nx, ny, z2));
  };

  // При изменении размера окна держим карту в границах.
  useEffect(() => {
    const onResize = () => setT((cur) => clamp(cur.x, cur.y, z));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clamp, z]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (z === 1 || (e.target as HTMLElement).closest(".map-zoom, .map-float")) return;
    drag.current = { x: e.clientX, y: e.clientY, tx: t.x, ty: t.y, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) > 4) {
      d.moved = true;
      setDragging(true);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (d.moved) setT(clamp(d.tx + dx, d.ty + dy, z));
  };
  const onPointerUp = () => {
    // Сбрасываем флаг после click, чтобы перетаскивание не считалось нажатием на пин.
    setTimeout(() => (drag.current = null), 0);
    setDragging(false);
  };

  const onPin = (code: string) => {
    if (drag.current?.moved) return;
    if (selected === code || !showCard) router.push(`/bikes/${code}`);
    else setSelected(code);
  };

  const sel = pins.find((p) => p.code === selected);
  const s = 1 / z;
  const pinTransform = `translate(-50%, -100%) scale(${s})`;
  const labelAll = z >= 1.6 || pins.length <= 12;

  return (
    <div>
      <div
        ref={box}
        className={`map${z > 1 ? " zoomed" : ""}${dragging ? " dragging" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className="map-layer" style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${z})` }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/map.svg" alt={alt} draggable={false} />
          {route && route.points.length > 1 && (
            <svg viewBox="0 0 1200 700" preserveAspectRatio="none" aria-hidden>
              <polyline
                points={route.points.map((p) => `${p.x},${p.y}`).join(" ")}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth={9}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
              <polyline
                points={route.points.map((p) => `${p.x},${p.y}`).join(" ")}
                fill="none"
                stroke="#2FA24A"
                strokeWidth={5}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray="2 10"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          {route?.start && (
            <span
              aria-hidden
              style={{
                position: "absolute",
                left: `${(route.start.x / 1200) * 100}%`,
                top: `${(route.start.y / 700) * 100}%`,
                width: 14,
                height: 14,
                borderRadius: "50%",
                background: "#0C0E0C",
                border: "3px solid #fff",
                transform: `translate(-50%, -50%) scale(${s})`,
              }}
            />
          )}

          <div
            className="pin-label"
            style={{
              left: `${warehouse.left}%`,
              top: `${warehouse.top}%`,
              transform: warehouse.below ? `translate(-50%, 18px) scale(${s})` : pinTransform,
              transformOrigin: warehouse.below ? "50% 0" : undefined,
            }}
          >
            <span className="body">{warehouse.label}</span>
            {!warehouse.below && <span className="tail" />}
          </div>

          {pins.map((p) => (
            <button
              key={p.code}
              type="button"
              className={`pin${labelAll || p.kind === "debt" || p.code === selected || p.label ? " labeled" : ""}${p.code === selected && showCard ? " selected" : ""}`}
              style={{ left: `${p.left}%`, top: `${p.top}%`, transform: pinTransform }}
              onClick={() => onPin(p.code)}
              aria-label={`${p.title}. ${p.subtitle}`}
              title={p.title}
            >
              <span className="body">
                <span className="ico" style={{ background: COLORS[p.kind], width: p.caption ? 28 : undefined, height: p.caption ? 28 : undefined }}>
                  <Bike size={p.caption ? 18 : 17} strokeWidth={2.2} aria-hidden />
                </span>
                {p.caption ? (
                  <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
                    <span className="name" style={{ fontSize: 12 }}>{p.label ?? p.code}</span>
                    <span style={{ fontSize: 11, color: "var(--text-2)", whiteSpace: "nowrap" }}>{p.caption}</span>
                  </span>
                ) : (
                  <span className="name">{p.label ?? p.code}</span>
                )}
              </span>
              <span className="tail" />
            </button>
          ))}
        </div>

        <div className="map-zoom">
          <button type="button" aria-label="Приблизить" onClick={() => zoomTo(z * 1.5)} disabled={z >= MAX_Z}>+</button>
          <button type="button" aria-label="Отдалить" onClick={() => zoomTo(z / 1.5)} disabled={z <= MIN_Z}>−</button>
        </div>

        {showCard && sel && (
          <Link href={`/bikes/${sel.code}`} className="map-float">
            <span className={`ico ${sel.kind === "debt" ? "red" : sel.kind === "rent" ? "green" : "grey"}`}>
              {sel.kind === "debt" ? <AlertTriangle size={20} strokeWidth={2.2} aria-hidden /> : <Bike size={20} strokeWidth={2.2} aria-hidden />}
            </span>
            <span className="lines">
              <b>{sel.title}</b>
              <span>{sel.subtitle}</span>
            </span>
          </Link>
        )}
      </div>
    </div>
  );
}
