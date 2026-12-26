import { appendFile, readFile } from 'node:fs/promises'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** The words that the licenses of other people's code ask us to hand on with it. */
const LICENSES = { fileName: 'licenses.md' }

/** The list leaves out what only a worker uses. */
const licenseOfMp3 = (): Plugin => ({
  name: 'license-of-mp3',
  async closeBundle() {
    const dir = 'node_modules/@breezystack/lamejs'
    const { name, version, license } = JSON.parse(await readFile(`${dir}/package.json`, 'utf8'))
    await appendFile(`dist/web/${LICENSES.fileName}`, `\n## ${name} - ${version} (${license})\n\n${await readFile(`${dir}/LICENSE`, 'utf8')}`)
  },
})

export default defineConfig(({ isSsrBuild }) => ({
  plugins: isSsrBuild ? [] : [react(), licenseOfMp3()],
  // The service ships as one file that needs nothing but Node.
  ssr: { noExternal: true, external: ['electron'] },
  build: isSsrBuild
    ? { license: LICENSES, target: 'node20', emptyOutDir: true, outDir: 'dist/server', rollupOptions: { input: { main: 'server/main.ts', mcp: 'server/mcp.ts', importChat: 'server/importChat.ts', desktop: 'desktop/main.ts' } } }
    : {
        license: LICENSES,
        outDir: 'dist/web',
        target: 'es2023',
        chunkSizeWarningLimit: 2000,
        rollupOptions: { input: ['index.html', 'room.html'] },
      },
}))
