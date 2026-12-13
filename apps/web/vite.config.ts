import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // 開発中は /api/* を API（wrangler dev, ポート 8787）に転送します。
    // 本番やローカルの Worker では、画面と API が同じオリジンで配信されます。
    proxy: {
      "/api": "http://localhost:8787",
    },
  },
});
