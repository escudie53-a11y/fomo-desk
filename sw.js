// No caching of data (it must always be fresh). Push notifications come in a later phase.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
