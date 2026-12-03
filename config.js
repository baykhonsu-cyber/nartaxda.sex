/* Quraşdırma. İstehsalda server ünvanını və Firebase məlumatlarını bura yaz. */
window.NERDAX = {
  // Oyun serveri (npm start ilə işə düşən server). Android emulyatorunda: ws://10.0.2.2:8080
  server: 'ws://localhost:8080',
  // Firebase veb tətbiq quraşdırması (Firebase Console → Project settings → Your apps).
  // null olanda yalnız test girişi (DEV_AUTH=1 ilə işləyən server) istifadə olunur.
  firebase: null,
};
