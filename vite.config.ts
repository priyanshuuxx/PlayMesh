import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
export default defineConfig({
  plugins: [react(), tailwind()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          map: ['leaflet'],
          react: ['react', 'react-dom', 'react-router-dom'],
          state: ['@tanstack/react-query', 'react-hook-form'],
          realtime: ['socket.io-client'],
        },
      },
    },
  },
});
