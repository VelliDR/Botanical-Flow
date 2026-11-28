import { registerSW } from 'virtual:pwa-register';
import './styles/theme.css';
import './styles/hud.css';
import { initApp } from './ui/app.ts';

initApp();

if ('serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisterError(error) {
      console.error('Service Worker registration failed:', error);
    }
  });
}
