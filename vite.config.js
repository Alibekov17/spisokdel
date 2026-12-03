import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // На этой машине vite по умолчанию слушает только IPv6 ::1, из-за чего
    // localhost недоступен из браузера — фиксируем IPv4 loopback.
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
