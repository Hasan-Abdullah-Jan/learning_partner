import type { MetadataRoute } from "next";

/** FR-PWA-01: installable, standalone PWA. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Learning Partner",
    short_name: "Learning",
    description: "A personal AI companion that teaches you, remembers you, and proves your progress.",
    id: "/",
    start_url: "/today",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#fbfaf7",
    theme_color: "#fbfaf7",
    categories: ["education", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
