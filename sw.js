const CACHE_PREFIX = 'luma-portal-';
const CACHE_VERSION = CACHE_PREFIX + 'v72';
const SHELL = [
    'index.html', 'study-home.js', 'assets/Arabic.jpg', 'assets/History.jpg', 'assets/English.jpg', 'assets/pdfjs/pdf.min.mjs', 'assets/pdfjs/pdf.worker.min.mjs', 'style.css', 'script.js', 'study-tools.js', 'portal-backend.js', 'video-notes.js',
    'supabase-config.js', 'manifest.json', 'Pic.png', '192.png', '512.png'
];
const appUrl = file => new URL(file, self.registration.scope).href;
const shellUrls = new Set(SHELL.map(appUrl));

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_VERSION);
        await cache.addAll(SHELL.map(file => new Request(appUrl(file), { cache: 'reload' })));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(names
            .filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_VERSION)
            .map(name => caches.delete(name)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET') return;

    const appHome = request.url === self.registration.scope || request.url === appUrl('index.html');
    if (request.mode === 'navigate' && appHome) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_VERSION);
            return (await cache.match(appUrl('index.html'))) || fetch(request);
        })());
        return;
    }

    if (!shellUrls.has(request.url)) return;
    event.respondWith((async () => {
        const cache = await caches.open(CACHE_VERSION);
        if (request.url === appUrl('supabase-config.js')) {
            return fetch(request, { cache: 'no-store' }).catch(async () =>
                (await cache.match(request)) || Response.error());
        }
        return (await cache.match(request)) || fetch(request);
    })());
});

// Push Notifications - for re-engaging users
self.addEventListener('push', (event) => {
  console.log('Push notification received');

  const options = {
    body: 'Study session reminder!',
    icon: appUrl('192.png'),
    badge: appUrl('192.png'),
    tag: 'luma-study-notification',
    requireInteraction: false,
    actions: [
      {
        action: 'dismiss',
        title: 'Dismiss'
      }
    ]
  };

  try {
    const data = event.data ? event.data.json() : {};
    options.body = data.body || options.body;
    options.title = data.title || 'Luma Study';
  } catch (error) {
    console.log('Push notification has no JSON data');
  }

  event.waitUntil(
    self.registration.showNotification(options.title || 'Luma Study', options)
  );
});

// Handle notification clicks
self.addEventListener('notificationclick', (event) => {
  console.log('Notification clicked:', event.action);
  event.notification.close();
  if (event.action === 'dismiss') return;

  const urlToOpen = self.registration.scope;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // Check if app window is already open
      for (let i = 0; i < clients.length; i++) {
        const client = clients[i];
        if (client.url === urlToOpen && 'focus' in client) {
          return client.focus();
        }
      }
      // Open new window if not found
      if (self.clients.openWindow) {
        return self.clients.openWindow(urlToOpen);
      }
    })
  );
});
