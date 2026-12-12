import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Tailwind は liquid-glass のコンポーネントが使う utility だけを吐かせる。
  // preflight は glass.css で読み込まないので MUI の CssBaseline と衝突しない。
  plugins: [react(), cloudflare(), tailwindcss()],
});
