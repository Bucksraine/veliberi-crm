import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Без плавающего значка Next в режиме разработки — мешает на скриншотах приложения.
  devIndicators: false,
  serverExternalPackages: ["@prisma/client", "grammy"],
  outputFileTracingIncludes: {
    "/api/contracts/**/*": ["./src/templates/*.docx"],
    "/contracts/*": ["./src/templates/*.docx"],
  },
  experimental: {
    // Запас под загрузку картинки QR СБП (сама картинка ограничена 3 МБ).
    serverActions: { bodySizeLimit: "4mb" },
  },
};

export default nextConfig;
