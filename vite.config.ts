import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // For GitHub project pages, change this to "/<repository-name>/".
  base: "/",
});
