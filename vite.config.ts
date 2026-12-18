import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served from https://himeshahuja.github.io/map-pathfinder/
export default defineConfig({
  base: '/map-pathfinder/',
  plugins: [react()],
});
