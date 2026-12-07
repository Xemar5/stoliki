import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { darkThemePlugin } from './src/darkTheme';
import { offlineApp } from './src/offlineApp';
import { touchHoverPlugin } from './src/touchHover';

// GitHub Pages serves project sites from /<repository>/, so the deploy workflow sets BASE_PATH.
export default defineConfig({ base: process.env.BASE_PATH ?? '/', plugins: [react(), offlineApp()], css: { postcss: { plugins: [darkThemePlugin(), touchHoverPlugin()] } } });
