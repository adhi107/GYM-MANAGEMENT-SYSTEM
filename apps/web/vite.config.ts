import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
const target = process.env.API_PROXY || 'http://127.0.0.1:8000';
const proxy = {'/api':target,'/health':target};

export default defineConfig({
  plugins: [react()],
  server: {proxy},
  preview: {proxy},
  build: {rollupOptions: {output: {manualChunks: {charts:['recharts'], query:['@tanstack/react-query']}}}},
});

