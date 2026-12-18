import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// 見出しの手書き文字は字の範囲ごとに後から届く。fontsource の swap では、届くまで
// ゴシックで出て入れ替わり、ちらつく。block にして、届くまで字を出さずに待つ。
const blockHandFont: Plugin = {
  name: "block-hand-font",
  enforce: "pre",
  transform(code, id) {
    if (!id.includes("@fontsource/yusei-magic/")) return;
    return code.replaceAll("font-display: swap;", "font-display: block;");
  },
};

export default defineConfig({
  plugins: [blockHandFont, react()],
  server: {
    port: 5173,
    // 開発中は /api/* を API（wrangler dev, ポート 8787）に転送します。
    // 本番やローカルの Worker では、画面と API が同じオリジンで配信されます。
    proxy: {
      "/api": "http://localhost:8787",
    },
  },
});
