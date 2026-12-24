import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ isSsrBuild }) => ({
  plugins: isSsrBuild ? [] : [react()],
  build: isSsrBuild
    ? { target: 'node20', emptyOutDir: true }
    : {
        outDir: 'dist/web',
        target: 'es2023',
        chunkSizeWarningLimit: 2000,
        rollupOptions: { input: ['index.html', 'room.html'] },
      },
}))
