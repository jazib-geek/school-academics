import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = env.VITE_API_BASE_URL || 'https://localhost:7093'
  const useLocalProxy = command === 'serve' &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(apiTarget)

  return {
    plugins: [react(), tailwindcss()],
    // LAN clients must use the dev server's origin, not their own localhost.
    define: useLocalProxy
      ? { 'import.meta.env.VITE_API_BASE_URL': 'window.location.origin' }
      : {},
    server: {
      host: '0.0.0.0',
      port: 5010,
      proxy: useLocalProxy ? {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          secure: false, // Local ASP.NET development certificate.
        },
      } : {},
    },
  }
})
