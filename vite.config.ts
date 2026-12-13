import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { exigerVariablesSupabase } from "./src/lib/supabaseEnv";

// https://vitejs.dev/config/
function versionJsonPlugin() {
  return {
    name: "generate-version-json",
    generateBundle() {
      const commit =
        process.env.APP_VERSION ||
        process.env.VITE_COMMIT_SHA ||
        process.env.COMMIT_SHA ||
        "dev";
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify(
          {
            version: commit,
            built_at: new Date().toISOString(),
          },
          null,
          2,
        ),
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // loadEnv lit .env et l'environnement du processus (prioritaire), comme Vite le fera pour import.meta.env.
  // Pas de valeur de repli : une variable absente doit arrêter la construction (issue #53).
  exigerVariablesSupabase(loadEnv(mode, process.cwd(), "VITE_"));

  return {
    server: {
      host: "::",
      port: 8080,
      hmr: {
        overlay: false,
      },
    },
    plugins: [
      react(),
      versionJsonPlugin(),
      process.env.SENTRY_AUTH_TOKEN &&
        sentryVitePlugin({
          org: process.env.SENTRY_ORG || "tutotech",
          project: process.env.SENTRY_PROJECT || "stop-repeat-family-flow",
          authToken: process.env.SENTRY_AUTH_TOKEN,
          ...(process.env.VITE_SENTRY_RELEASE
            ? { release: { name: process.env.VITE_SENTRY_RELEASE } }
            : {}),
          sourcemaps: { filesToDeleteAfterUpload: ["./dist/**/*.map"] },
        }),
    ].filter(Boolean),
    build: {
      sourcemap: true,
      rollupOptions: {
        output: {
          /*
           * Isole les dépendances les plus volumineuses dans des chunks
           * séparés afin qu'elles soient mises en cache indépendamment du
           * code applicatif et chargées seulement lorsque c'est nécessaire.
           */
          manualChunks(id: string) {
            if (id.includes("node_modules/recharts")) return "charts";
            if (id.includes("node_modules/@supabase/supabase-js"))
              return "supabase";
          },
        },
      },
    },
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "./src"),
      },
    },
  };
});
