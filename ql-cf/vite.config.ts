import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["lyn-co-logo.jpg", "lyn-co-icon-192.png", "lyn-co-icon-512.png", "salon-login-illustration.svg"],
      manifest: {
        id: "/lyn-co/",
        name: "Lyn & Co Salon and Spa",
        short_name: "Lyn & Co",
        description: "Lyn & Co salon and spa customer, staff, and admin app.",
        start_url: "/lyn-co/login",
        scope: "/lyn-co/",
        display: "standalone",
        background_color: "#fff8fb",
        theme_color: "#fff0f5",
        icons: [
          {
            src: "/lyn-co-icon-192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "/lyn-co-icon-512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "/lyn-co-icon-512.png",
            sizes: "any",
            type: "image/png",
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://localhost:4000",
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
    strictPort: true,
    proxy: {
      "/api": "http://localhost:4000",
    },
  },
});