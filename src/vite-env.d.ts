/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/vanillajs" />

interface Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface Window {
  webkitAudioContext?: typeof AudioContext;
}
