import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import publishedPosts from './scripts/published-posts-plugin.js'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [publishedPosts(), react()],
  build: {
    target: 'esnext',
    outDir: 'dist',
    assetsDir: 'assets'
  },
  assetsInclude: ['**/*.PNG', '**/*.png'],  // Add support for PNG files
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  }
})
