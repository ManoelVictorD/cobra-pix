import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // O plugin do Tailwind v4 é obrigatório: sem ele o `@import "tailwindcss"`
  // gera só o preflight e nenhum utilitário (o site nasce sem estilo).
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/v1': 'http://localhost:3000',
      '/p': 'http://localhost:3000',
      '/health': 'http://localhost:3000',
    },
  },
});
