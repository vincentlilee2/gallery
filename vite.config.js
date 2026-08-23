import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 18920,          // gallery 前端端口
    proxy: {
      '/api': {
        target: 'http://localhost:18910',
        changeOrigin: true,
      },
    },
  },
});
