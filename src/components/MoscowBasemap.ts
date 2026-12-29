import type * as Leaflet from "leaflet";
import { LIGHT, type Flavor } from "@protomaps/basemaps";
import { FetchSource, PMTiles, TileType } from "pmtiles";
import { CenteredTextSymbolizer, CircleSymbolizer, GroupSymbolizer, OffsetTextSymbolizer, labelRules, leafletLayer, paintRules } from "protomaps-leaflet";

const palette: Flavor = {
  ...LIGHT,
  background: "#f2efe9", earth: "#f2efe9", buildings: "#e4ded3",
  park_a: "#cfe7bc", park_b: "#dfecd2", wood_a: "#cfe7bc", wood_b: "#d9e8c9",
  water: "#a6d2f2", highway: "#ffd966", highway_casing_early: "#e3b341", highway_casing_late: "#e3b341",
  major: "#fff0c7", major_casing_late: "#d6cfc2", minor_a: "#fffdfa", minor_b: "#ffffff",
  minor_casing: "#e2dbce", roads_label_major: "#3a352c", roads_label_minor: "#534c42",
  subplace_label: "#50594d", city_label: "#384438",
};
const names = ["name:ru", "name"];

class LocalArchive extends FetchSource {
  override getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string) {
    const timeout = AbortSignal.timeout(8_000);
    return super.getBytes(offset, length, signal ? AbortSignal.any([signal, timeout]) : timeout, etag);
  }
}

export async function moscowBasemap(L: typeof Leaflet, path: string, attribution: string) {
  const archive = new PMTiles(new LocalArchive(new URL(path, window.location.origin).href));
  const header = await archive.getHeader();
  if (header.tileType !== TileType.Mvt || header.maxZoom < 14 || header.minLon >= header.maxLon || header.minLat >= header.maxLat) {
    throw new Error("Архив не содержит ожидаемых векторных тайлов");
  }
  const bounds = L.latLngBounds([header.minLat, header.minLon], [header.maxLat, header.maxLon]);
  // The Canvas adapter expects the same Leaflet instance as the host map.
  (window as Window & { L?: typeof Leaflet }).L = L;
  const layer = leafletLayer({
    url: archive, bounds, noWrap: true, attribution, className: "live-map-basemap",
    maxDataZoom: header.maxZoom, maxZoom: 19, keepBuffer: 1,
    devicePixelRatio: Math.min(2, window.devicePixelRatio || 1), backgroundColor: palette.background,
    paintRules: paintRules(palette),
    labelRules: [
      {
        dataLayer: "pois", minzoom: 14,
        filter: (_zoom, feature) => feature.props.kind === "station",
        symbolizer: new GroupSymbolizer([
          new CircleSymbolizer({ radius: 3.5, fill: "#335b72", stroke: "#fff", width: 1 }),
          new OffsetTextSymbolizer({ labelProps: names, fill: "#294858", stroke: "#fff", width: 2, offsetX: 7, offsetY: 3, font: "600 12px sans-serif" }),
        ]),
      },
      {
        dataLayer: "places", minzoom: 12, maxzoom: 16,
        filter: (_zoom, feature) => feature.props.kind === "neighbourhood" || feature.props.kind === "macrohood",
        symbolizer: new CenteredTextSymbolizer({ labelProps: names, fill: palette.subplace_label, stroke: "#fffdfa", width: 2, font: "600 11px sans-serif" }),
      },
      ...labelRules(palette, "ru"),
    ],
  });
  if (!(layer instanceof L.GridLayer)) throw new Error("Рендер подложки не создан");
  return { layer, bounds };
}
