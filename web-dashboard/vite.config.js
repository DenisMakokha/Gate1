import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// GATE1_DEV_API points the development server at another Gate 1 for /api, such as a rehearsal
// stack on this machine: GATE1_DEV_API=https://127.0.0.1 npm run dev
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: process.env.GATE1_DEV_API || 'http://localhost:8000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
