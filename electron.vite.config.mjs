import { resolve } from 'path'
import { readFileSync } from 'fs'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { milkdownFixes } from './vite.milkdown-fixes.mjs'

// Inject the package version into the renderer at build time so the UI can show
// it (matches app.getVersion(), which also reads package.json).
const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf-8'))

export default defineConfig({
  main: {
    // The updater compares against the package version; unpackaged runs
    // (dev, tests) would otherwise get Electron's own from app.getVersion().
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __HM_OFFICIAL_SYNC__: JSON.stringify(process.env.HM_OFFICIAL_SYNC === '1')
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.js'),
          'workspace-watcher-worker': resolve(__dirname, 'src/main/workspace-watcher-worker.js'),
          'workspace-watcher-host': resolve(__dirname, 'src/main/workspace-watcher-host.js'),
          'terminal-host': resolve(__dirname, 'src/main/terminal/terminal-host.js'),
          'office-reader': resolve(__dirname, 'src/main/ai/office-reader.js')
        },
        // Native code: required at run time from node_modules (asarUnpack).
        external: ['node-pty'],
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
          chunkFileNames: 'chunks/[name]-[hash].cjs'
        }
      }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.js') }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __MOBILE_BUILD__: 'false'
    },
    resolve: {
      alias: {
        'cytoscape/dist/cytoscape.umd.js': 'cytoscape/dist/cytoscape.esm.mjs'
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          plantuml: resolve(__dirname, 'src/renderer/plantuml.html')
        }
      }
    },
    plugins: [milkdownFixes(), react()]
  }
})
