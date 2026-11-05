import type { MetadataRoute } from "next";

// Установка приложения курьера на главный экран телефона (PWA).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Велибери — аренда электровелосипедов",
    short_name: "Велибери",
    description: "Аренда электровелосипедов для курьеров: ваш байк, оплата и точки выдачи",
    start_url: "/app",
    scope: "/app",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0C0E0C",
    theme_color: "#0C0E0C",
    lang: "ru",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
