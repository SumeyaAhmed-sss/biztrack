import { defineConfig, lazyPlugins } from "vite-plus";
import { config as loadEnv } from "dotenv";
import { nitro } from "nitro/vite";

import { tanstackStart } from "@tanstack/react-start/plugin/vite";

import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Server code reads process.env. On Vercel it is already filled in.
if (!process.env.VERCEL) loadEnv({ path: [".env.local", ".env"], quiet: true });

const config = defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    ignorePatterns: ["src/routeTree.gen.ts", "drizzle/**"],
  },
  lint: {
    ignorePatterns: ["src/routeTree.gen.ts", "drizzle/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
  resolve: { tsconfigPaths: true },
  test: {
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["src/**/*.test.ts"] },
      },
      {
        // Runs services against the biztrack_test database with in-memory files.
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: ["tests/integration/global-setup.ts"],
          setupFiles: ["tests/integration/setup-env.ts"],
          fileParallelism: false,
          testTimeout: 180_000, // the test database is remote (Neon)
          hookTimeout: 60_000,
        },
      },
    ],
  },
  plugins: lazyPlugins(() => [
    tailwindcss(),
    tanstackStart(),
    // Server build; produces Vercel Functions when built on Vercel. Not needed under vitest.
    ...(process.env.VITEST ? [] : [nitro()]),
    viteReact(),
  ]),
});

export default config;
