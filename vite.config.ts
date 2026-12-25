import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ isSsrBuild }) => ({
  plugins: isSsrBuild ? [] : [react()],
  // The service ships as one file that needs nothing but Node.
  ssr: { noExternal: true },
  build: isSsrBuild
    ? { target: 'node20', emptyOutDir: true, outDir: 'dist/server', rollupOptions: { input: ['server/main.ts', 'server/mcp.ts', 'server/importChat.ts'] } }
    : {
        outDir: 'dist/web',
        target: 'es2023',
        chunkSizeWarningLimit: 2000,
        rollupOptions: { input: ['index.html', 'room.html'] },
      },
}))
