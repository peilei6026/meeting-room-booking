/* 只为了让系统把星河工作台装成独立 App：不缓存任何请求，保证内容永远是最新的 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
