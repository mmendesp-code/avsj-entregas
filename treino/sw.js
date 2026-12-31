// Guarda o app de TREINO no celular para testar sem internet. Não toca no cache do app da operação.
const CACHE = "entregas-treino-v1";
const ARQS = ["./", "index.html", "treino.js", "treino.css", "qrcode.js", "../app.js", "../mapa.js", "../mdfe.js", "../mapa/mapa-simulado.json", "../style.css", "../supabase.js", "../591.supabase.js", "../icone.svg"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQS)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("entregas-treino-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return; // dados do Supabase não passam por aqui
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await Promise.race([fetch(e.request, { cache: "no-cache" }), new Promise((_, rej) => setTimeout(() => rej(new Error("lento")), 5000))]);
      if (r.ok && e.request.mode !== "navigate") c.put(e.request, r.clone());
      return r;
    } catch {
      return (await c.match(e.request, { ignoreSearch: true })) || (e.request.mode === "navigate" && await c.match("index.html")) || Response.error();
    }
  })());
});
