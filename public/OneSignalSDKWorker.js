try {
  importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");
} catch (e) {}

// ── Modo sin conexión (Modo Misa) ─────────────────────────────────────────
// Guarda la aplicación en el teléfono para que abra sin internet (capilla).
// Las letras (PDF) y la pauta se guardan aparte desde la propia app.
const MJ_CACHE = "mj-offline-v1";
const MJ_BASE = ["/manifest.json", "/LOGOMJ2.png", "/pdfjs/pdf.min.js", "/pdfjs/pdf.worker.min.js"];

const archivosDe = (html) => [...new Set([...html.matchAll(/(?:src|href)="(\/static\/[^"]+)"/g)].map((m) => m[1]))];
const esperar = (ms) => new Promise((_, no) => setTimeout(() => no(new Error("lento")), ms));

// Guarda una versión de la app SOLO si se pudieron bajar todos sus archivos.
// (Guardar la página nueva sin sus archivos dejaba la app en blanco con mala señal.)
async function guardarVersion(c, res) {
  const html = await res.clone().text();
  const archivos = archivosDe(html);
  if (!archivos.some((a) => a.includes("/js/main."))) throw new Error("no es la app");
  await Promise.all(archivos.map(async (u) => (await c.match(u)) || c.add(u)));
  await c.put("/", res.clone());
  // Se borran los archivos de versiones anteriores
  const viejos = (await c.keys()).filter((k) => {
    const p = new URL(k.url).pathname;
    return new URL(k.url).origin === self.location.origin && p.startsWith("/static/") && !p.endsWith(".map") && /\/main\./.test(p) && !archivos.includes(p);
  });
  await Promise.all(viejos.map((k) => c.delete(k)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const c = await caches.open(MJ_CACHE);
        await Promise.all(MJ_BASE.map((u) => c.add(u).catch(() => {})));
        await guardarVersion(c, await fetch("/", { cache: "reload" }));
      } catch (e) {}
      self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const ks = await caches.keys();
        await Promise.all(ks.filter((k) => k.startsWith("mj-offline-") && k !== MJ_CACHE).map((k) => caches.delete(k)));
        // Limpieza: cada revisión de versión dejaba una copia guardada («/?_v=…»)
        const c = await caches.open(MJ_CACHE);
        const basura = (await c.keys()).filter((k) => /[?&]_v=/.test(k.url));
        await Promise.all(basura.map((k) => c.delete(k)));
      } catch (e) {}
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const mismo = url.origin === self.location.origin;
  const cdn = /^(cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(url.hostname);
  if (!mismo && !cdn) return;
  if (mismo && (url.pathname.startsWith("/api/") || url.pathname.includes("OneSignal") || url.searchParams.has("_v"))) return;

  // Página de la app: la versión nueva si llega completa a tiempo; si no, la guardada
  if (req.mode === "navigate") {
    if (url.pathname !== "/" && url.pathname !== "/index.html") return; // otras páginas (p. ej. pauta pública): directo a la red
    event.respondWith(
      (async () => {
        const c = await caches.open(MJ_CACHE);
        const guardada = await c.match("/");
        const red = (async () => {
          const res = await fetch(req);
          if (res && res.ok) await guardarVersion(c, res).catch((e) => {
            if (guardada) throw e;
          });
          else if (guardada) throw new Error("sin respuesta útil");
          return res;
        })();
        event.waitUntil(red.catch(() => {}));
        try {
          return guardada ? await Promise.race([red, esperar(5000)]) : await red;
        } catch (e) {
          if (guardada) return guardada;
          return new Response("Sin conexión", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
        }
      })()
    );
    return;
  }

  // Archivos de la app, pdf.js y tipografías: copia guardada primero
  event.respondWith(
    (async () => {
      const c = await caches.open(MJ_CACHE);
      const guardada = await c.match(req);
      // Los de /static/ y /pdfjs/ no cambian nunca: no se vuelven a descargar
      if (guardada && mismo && /^\/(static|pdfjs)\//.test(url.pathname)) return guardada;
      const red = fetch(req)
        .then((res) => {
          if (res && (res.ok || res.type === "opaque")) c.put(req, res.clone()).catch(() => {});
          return res;
        })
        .catch(() => null);
      if (guardada) return guardada;
      const res = await red;
      return res || new Response("", { status: 504 });
    })()
  );
});
