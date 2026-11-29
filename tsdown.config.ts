import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/app/pagamoz.main.ts"],
  format: "esm",
  platform: "node",
  target: "node20",
  dts: true,
  outDir: "dist",
});
