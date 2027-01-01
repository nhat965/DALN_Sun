import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {fileURLToPath} from 'node:url';
export default defineConfig({base:'/app/', resolve:{alias:{'@':fileURLToPath(new URL('./src',import.meta.url))}},plugins:[react(),tailwindcss()], build:{manifest:true,chunkSizeWarningLimit:700, rollupOptions:{output:{manualChunks:{spatial:['three'],charts:['echarts/core','echarts/charts','echarts/components','echarts/renderers']}}}}, server:{proxy:{'/studio':'http://127.0.0.1:18884','/store':'http://127.0.0.1:18884','/product':'http://127.0.0.1:18884','/twin':'http://127.0.0.1:18884','/replay':'http://127.0.0.1:18884'}}});
