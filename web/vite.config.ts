import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  // Dev: `npm start` in the repo root runs the API on 8787.
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
})
