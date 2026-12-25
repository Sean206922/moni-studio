import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ isSsrBuild }) => ({
  plugins: isSsrBuild ? [] : [react()],
  // The service ships as one file that needs nothing but Node.
  ssr: { noExternal: true, external: ['electron'] },
  build: isSsrBuild
    ? { target: 'node20', emptyOutDir: true, outDir: 'dist/server', rollupOptions: { input: { main: 'server/main.ts', mcp: 'server/mcp.ts', importChat: 'server/importChat.ts', desktop: 'desktop/main.ts' } } }
    : {
        outDir: 'dist/web',
        target: 'es2023',
        chunkSizeWarningLimit: 2000,
        rollupOptions: { input: ['index.html', 'room.html'] },
      },
}))
