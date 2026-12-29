"use client";

import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bike, LocateFixed } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { loadFleetRoute } from "@/app/(crm)/map-actions";
import { clusterProjected, FLEET_COLORS, type FleetMapBike } from "@/lib/fleet-map";
import { WAREHOUSE } from "@/lib/geo";
import { rub } from "@/lib/money";
import type { StarlineTracks } from "@/lib/starline-api";

type Engine = { L: typeof Leaflet; map: Leaflet.Map; pins: Leaflet.LayerGroup; route: Leaflet.LayerGroup; focus: Leaflet.LayerGroup };
type LocatedBike = FleetMapBike & { position: NonNullable<FleetMapBike["position"]> };

const stamp = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short" });
const position = (bike: LocatedBike): Leaflet.LatLngTuple => [bike.position.lat, bike.position.lng];

function coordinates(bikes: FleetMapBike[]): LocatedBike[] {
  return bikes.filter((bike): bike is LocatedBike => bike.position !== null);
}

function fit({ L, map }: Engine, locations: Leaflet.LatLngTuple[]) {
  if (!locations.length) map.setView([WAREHOUSE.lat, WAREHOUSE.lng], 12, { animate: false });
  else map.fitBounds(L.latLngBounds(locations), { padding: [44, 44], maxZoom: 16, animate: false });
}

function pinVisual(bike: LocatedBike, selected: boolean) {
  const visual = document.createElement("span");
  visual.className = "pin" + (selected ? " selected" : "");
  const body = document.createElement("span");
  body.className = "body";
  const icon = document.createElement("span");
  icon.className = "ico";
  icon.style.backgroundColor = FLEET_COLORS[bike.kind];
  // Static bicycle glyph, matching the original marker.
  icon.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><path d="M15 6h2l2 5M12 17.5V14l-3-3 2-3 2 3h3"/><circle cx="13.5" cy="5.5" r="1"/></svg>';
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = bike.code;
  const signal = document.createElement("i");
  signal.className = "live-map-signal " + bike.connection.toLowerCase();
  const tail = document.createElement("span");
  tail.className = "tail";
  body.append(icon, name, signal);
  visual.append(body, tail);
  return visual;
}

function clusterPins(engine: Engine, bikes: LocatedBike[], selected: string, select: (code: string) => void, expand: (members: string[]) => void) {
  const { L, map, pins } = engine;
  pins.clearLayers();
  const groups = clusterProjected(bikes.map((bike) => {
    const { x, y } = map.project(position(bike), map.getZoom());
    return { x, y, item: bike };
  }));
  for (const { items, x, y } of groups) {
    if (items.length === 1) {
      const bike = items[0];
      const element = pinVisual(bike, bike.code === selected);
      const icon = L.divIcon({ className: "live-map-marker", html: element, iconSize: [34, 41], iconAnchor: [17, 41] });
      L.marker(position(bike), { icon, title: bike.code + " · " + bike.gps, zIndexOffset: bike.code === selected ? 100 : 0 })
        .on("click", () => select(bike.code)).addTo(pins);
      continue;
    }
    const label = "Велосипедов в группе: " + items.length;
    const element = document.createElement("span");
    element.className = "live-map-cluster";
    element.textContent = String(items.length);
    const icon = L.divIcon({ className: "live-map-marker", html: element, iconSize: [38, 38], iconAnchor: [19, 19] });
    L.marker(map.unproject([x, y]), { icon, title: label }).on("click", () => {
      const bounds = L.latLngBounds(items.map(position));
      const next = Math.min(19, Math.max(map.getZoom() + 1, map.getBoundsZoom(bounds, false, L.point(88, 88))));
      if (map.getZoom() >= 19 || bounds.getSouthWest().equals(bounds.getNorthEast(), 0.000001)) {
        expand(items.map((bike) => bike.code));
      } else {
        map.setView(bounds.getCenter(), next, { animate: false });
      }
    }).addTo(pins);
  }
}

function moscowInput(time: number) {
  return new Date(time + 3 * 60 * 60_000).toISOString().slice(0, 16);
}

const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

export function LiveFleetMap({ bikes, initialSelected, archive, tiles, sync, now, single = false }: {
  bikes: FleetMapBike[]; initialSelected?: string; archive?: string | null; tiles: string | null; sync: string; now: number; single?: boolean;
}) {
  const router = useRouter();
  const host = useRef<HTMLDivElement>(null);
  const initialFit = useRef(false);
  const routeRequest = useRef(0);
  const [engine, setEngine] = useState<Engine>();
  const [selected, setSelected] = useState(initialSelected ?? "");
  const [group, setGroup] = useState<string[]>([]);
  const [basemapStatus, setBasemapStatus] = useState(archive ? "Загрузка подложки…" : tiles ? "" : "Координатная сетка");
  const [mapError, setMapError] = useState(false);
  const [routeOpen, setRouteOpen] = useState(false);
  const [period, setPeriod] = useState({ from: moscowInput(now - 60 * 60_000), to: moscowInput(now) });
  const [route, setRoute] = useState<{ code: string; tracks: StarlineTracks; clipped: boolean }>();
  const [routeError, setRouteError] = useState("");
  const [pointIndex, setPointIndex] = useState(0);
  const [pending, start] = useTransition();
  const bike = bikes.find((item) => item.code === selected);
  const tracks = route?.code === selected ? route.tracks : undefined;
  const points = useMemo(() => tracks?.flat() ?? [], [tracks]);
  const loadedPoint = points[pointIndex];
  const missing = bikes.filter((item) => !item.position).length;

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [router]);

  function select(code: string) {
    routeRequest.current++;
    setSelected(code);
    setGroup([]);
    setRouteOpen(false);
    setRouteError("");
    setRoute(undefined);
    setPointIndex(0);
  }

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    initialFit.current = false;
    import("leaflet").then((L) => {
      if (disposed || !host.current) return;
      const map = L.map(host.current, { zoomControl: false, minZoom: 2, maxZoom: 19, scrollWheelZoom: false });
      map.attributionControl.setPrefix('<a href="/licenses/leaflet.txt" title="Лицензия Leaflet (BSD 2-Clause)">Leaflet</a>');
      map.setView([WAREHOUSE.lat, WAREHOUSE.lng], 12);
      class CoordinateGrid extends L.GridLayer {
        override createTile(coordinate: Leaflet.Coords) {
          const tile = document.createElement("div");
          tile.className = "live-map-grid";
          const corner = map.unproject(coordinate.multiplyBy(256), coordinate.z);
          tile.textContent = corner.lat.toFixed(3) + "°, " + corner.wrap().lng.toFixed(3) + "°";
          return tile;
        }
      }
      new CoordinateGrid({ pane: "tilePane" }).addTo(map);
      const addRaster = () => {
        if (!tiles) return;
        L.tileLayer(tiles, {
          maxZoom: 19,
          attribution: OSM_ATTRIBUTION,
        }).on("tileerror", () => setBasemapStatus("Часть подложки недоступна")).on("tileload", () => setBasemapStatus("")).addTo(map);
      };
      if (archive) {
        setBasemapStatus("Загрузка подложки…");
        void import("./MoscowBasemap").then(({ moscowBasemap }) => moscowBasemap(L, archive, OSM_ATTRIBUTION)).then(({ layer, bounds }) => {
          if (disposed) return;
          const coverage = () => setBasemapStatus(bounds.contains(map.getCenter()) ? "" : "За пределами подложки Москвы");
          coverage();
          map.on("moveend", coverage);
          layer.addTo(map);
        }).catch(() => {
          if (disposed) return;
          setBasemapStatus("Уличная подложка недоступна");
          addRaster();
        });
      } else {
        setBasemapStatus(tiles ? "" : "Координатная сетка");
        addRaster();
      }
      const pins = L.layerGroup().addTo(map);
      const route = L.layerGroup().addTo(map);
      const focus = L.layerGroup().addTo(map);
      const resize = new ResizeObserver(() => map.invalidateSize({ pan: false }));
      resize.observe(host.current);
      cleanup = () => { resize.disconnect(); map.remove(); };
      host.current.dataset.ready = "true";
      setEngine({ L, map, pins, route, focus });
    }).catch(() => { if (!disposed) setMapError(true); });
    return () => { disposed = true; cleanup?.(); };
  }, [archive, tiles]);

  useEffect(() => {
    if (!engine) return;
    const located = coordinates(bikes);
    if (!initialFit.current && located.length) {
      const requested = located.find((item) => item.code === initialSelected);
      fit(engine, requested ? [position(requested)] : located.map(position));
      initialFit.current = true;
    }
    const visible = tracks ? located.filter((item) => item.code === selected) : located;
    const refresh = () => clusterPins(engine, visible, selected, select, setGroup);
    refresh();
    engine.map.on("zoomend", refresh);
    return () => { engine.map.off("zoomend", refresh); };
  }, [engine, bikes, selected, initialSelected, tracks]);

  useEffect(() => {
    if (!engine) return;
    engine.focus.clearLayers();
    if (bike?.position && bike.position.accuracy && !tracks) engine.L.circle([bike.position.lat, bike.position.lng], {
      radius: bike.position.accuracy, color: FLEET_COLORS[bike.kind], fillOpacity: 0.08, weight: 1, interactive: false,
    }).addTo(engine.focus);
    if (loadedPoint) engine.L.circleMarker([loadedPoint.lat, loadedPoint.lng], {
      radius: 5, color: "#1f5227", fillOpacity: 0.9, weight: 3, interactive: false,
    }).addTo(engine.focus);
  }, [engine, bike, tracks, loadedPoint]);

  useEffect(() => {
    if (!engine) return;
    engine.route.clearLayers();
    if (!tracks?.length) return;
    const lines: Leaflet.LatLngTuple[][] = tracks.map((track) => track.map((point) => [point.lat, point.lng]));
    for (const line of lines) {
      if (line.length === 1) engine.L.circleMarker(line[0], { color: "#2b6f37", radius: 3, interactive: false }).addTo(engine.route);
    }
    engine.L.polyline(lines, { color: "#2b6f37", weight: 4, interactive: false, smoothFactor: 0.8 }).addTo(engine.route);
    fit(engine, lines.flat());
  }, [engine, tracks]);

  function choose(code: string) {
    select(code);
    const target = coordinates(bikes).find((item) => item.code === code);
    if (engine && target) fit(engine, [position(target)]);
  }

  const totalPoints = points.length;
  return <div className="live-fleet-map" id={single ? undefined : "fleet-map"}>
    <div className="map live-map-frame" aria-label="Географическая карта">
      <div className="live-map-surface" ref={host} aria-label="Карта StarLine" />
      {mapError && <p className="live-map-notice" role="status">Карта недоступна</p>}
      <div className="map-zoom">
        <button type="button" aria-label="Приблизить" onClick={() => engine?.map.zoomIn(1, { animate: false })}>+</button>
        <button type="button" aria-label="Отдалить" onClick={() => engine?.map.zoomOut(1, { animate: false })}>−</button>
        <button type="button" aria-label={single ? "Показать последнюю позицию" : "Показать весь парк"} onClick={() => {
          select(single ? selected : "");
          if (engine) fit(engine, coordinates(bikes).map(position));
        }}>
          <LocateFixed size={18} aria-hidden />
        </button>
      </div>
      {bike && <div className="map-float live-map-float">
        <span className={"ico " + (bike.kind === "debt" ? "red" : bike.kind === "rent" ? "green" : "grey")}><Bike size={21} aria-hidden /></span>
        <div className="lines">
          <b><Link href={"/bikes/" + encodeURIComponent(bike.code)}>{bike.code}</Link> · {bike.label}</b>
          <span>{bike.gps}</span>
          <span>{bike.position ? "Последняя известная позиция · " + stamp.format(bike.position.at) + " МСК" + (bike.position.stale ? " · устарела" : "") : "Координат пока нет"}</span>
        </div>
      </div>}
      {basemapStatus && <span className="live-map-grid-note" aria-live="polite">{basemapStatus}</span>}
    </div>

    <div className="live-map-controls live-map-picker">
      {!single && <label>Велосипед <select value={selected} onChange={(e) => choose(e.target.value)}>
        <option value="">Весь парк</option>
        {bikes.map((item) => <option value={item.code} key={item.code}>{item.code}{!item.position ? " · без координат" : ""}</option>)}
      </select></label>}
      <span className="soft small">{sync}{missing ? " · без координат " + missing : ""}</span>
    </div>
    {!!group.length && <div className="live-map-controls" aria-label="Велосипеды в группе">
      {group.map((code) => <button key={code} type="button" className="btn btn-light" onClick={() => choose(code)}>{code}</button>)}
      <button type="button" className="link" onClick={() => setGroup([])}>Закрыть</button>
    </div>}
    {bike && <div className="live-map-controls live-map-record">
      {bike.client && <Link className="link" href={"/clients/" + bike.client.id}>{bike.client.name}</Link>}
      {bike.contract && <>
        <Link className="link" href={"/contracts/" + bike.contract.id}>{bike.contract.label}</Link>
        <Link className="link" href={"/payments?contract=" + bike.contract.id}>К оплате {rub(bike.debt)}</Link>
      </>}
      {bike.hasHistory && <button type="button" className="link" aria-expanded={routeOpen} onClick={() => setRouteOpen(!routeOpen)}>История маршрута</button>}
      {(bike.position?.speed != null || bike.position?.accuracy != null) && <div className="live-map-measurements">
        {bike.position?.speed != null && <span>{bike.position.speed} км/ч при фиксации</span>}
        {bike.position?.accuracy != null && <span>Радиус {bike.position.accuracy} м</span>}
      </div>}
    </div>}
    {bike && routeOpen && <form className="live-map-controls live-map-route" onSubmit={(event) => {
      event.preventDefault();
      const code = bike.code;
      const request = ++routeRequest.current;
      setRoute(undefined);
      setRouteError("");
      start(async () => {
        const result = await loadFleetRoute(code, period.from, period.to);
        if (request !== routeRequest.current) return;
        if (result.error) { setRouteError(result.error); return; }
        if (result.route) {
          setPointIndex(0);
          setRoute({ code, tracks: result.route.tracks, clipped: result.route.clipped });
        }
      });
    }}>
      <label>Начало (МСК) <input required type="datetime-local" value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} /></label>
      <label>Конец (МСК) <input required type="datetime-local" value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} /></label>
      <button className="btn btn-light" disabled={pending}>{pending ? "Загрузка…" : "Показать маршрут"}</button>
      {routeError && <span role="alert">{routeError}</span>}
      {tracks && !totalPoints && <span role="status">За доступный интервал точек нет</span>}
      {tracks && route?.clipped && <span>Период ограничен текущей привязкой</span>}
      {loadedPoint && <label className="live-map-route-point">Точка {pointIndex + 1} из {totalPoints}
        <input aria-label="Точка маршрута" type="range" min={0} max={totalPoints - 1} value={pointIndex}
          onChange={(e) => setPointIndex(Number(e.target.value))} />
        <span>{stamp.format(loadedPoint.at * 1000)} МСК{loadedPoint.speed === null ? "" : " · " + loadedPoint.speed + " км/ч"}</span>
      </label>}
    </form>}
  </div>;
}
