import { resolve } from 'path'
import { defineConfig } from 'vite'

// The server bundle ships with no node_modules, so every package is inlined.
// ssh2 tries two optional native add-ons inside try/catch and falls back to
// plain JS without them; leave those out of the bundle.
export default defineConfig({
  resolve: {
    alias: {
      '@main': resolve('src/main'),
      '@shared': resolve('src/shared')
    }
  },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: 'src/server/index.ts',
    outDir: 'out/server',
    target: 'node24',
    emptyOutDir: true,
    minify: false,
    rolldownOptions: {
      external: ['cpu-features', /\.node$/],
      output: { format: 'cjs', entryFileNames: 'index.js', strict: true }
    }
  }
})
