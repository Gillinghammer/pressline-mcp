import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      // Only a Worker can import WebAssembly. Without a module, the renderer loads the file itself.
      '@resvg/resvg-wasm/index_bg.wasm': fileURLToPath(
        new URL('./apps/worker/test/no-wasm.ts', import.meta.url),
      ),
      'cloudflare:workers': fileURLToPath(
        new URL('./apps/worker/test/runtime.ts', import.meta.url),
      ),
    },
  },
  test: { server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } } },
})
