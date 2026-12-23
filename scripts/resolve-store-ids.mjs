// Agrega a supabase/data/pe_store_products.json el id de cada producto en cada cadena ("id" en cada tienda),
// que es lo que se usa para consultar precios (src/lib/prices/fetch.ts). No cambia nada más del archivo.
//   - Tottus: viene en la URL (/articulo/<id>/…).
//   - Plaza Vea y Wong (VTEX): se consulta la API pública por el slug de la URL.
// Tambo no se consulta: no publica precios por producto.
//
// Uso: node scripts/resolve-store-ids.mjs   (~5 min; vuelve a correr solo lo que falte)
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("../supabase/data/pe_store_products.json", import.meta.url);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";
const HOSTS = { plazavea: "www.plazavea.com.pe", wong: "www.wong.pe" };
const CONCURRENCY = 6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const products = JSON.parse(readFileSync(FILE, "utf8"));

async function vtexId(store, url) {
  const slug = /\.pe\/(.+)\/p$/.exec(url)?.[1];
  if (!slug) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`https://${HOSTS[store]}/api/catalog_system/pub/products/search/${slug}/p`, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) return (await res.json())[0]?.productId ?? null;
      if (res.status === 404) return null;
    } catch {}
    await sleep(1500 * (attempt + 1));
  }
  return undefined; // no se pudo consultar: se reintenta en la próxima corrida
}

const pending = [];
for (const p of products) {
  for (const s of p.stores) {
    if (s.id !== undefined) continue;
    if (s.store === "tottus") s.id = /\/articulo\/(\d+)/.exec(s.url ?? "")?.[1] ?? null;
    else if (s.store in HOSTS) pending.push(s);
  }
}
console.log(`${pending.length} productos de Plaza Vea / Wong por consultar`);

let done = 0;
async function worker() {
  while (pending.length) {
    const s = pending.shift();
    const id = await vtexId(s.store, s.url);
    if (id !== undefined) s.id = id;
    if (++done % 500 === 0) {
      console.log(`  ${done}…`);
      writeFileSync(FILE, JSON.stringify(products, null, 1));
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
writeFileSync(FILE, JSON.stringify(products, null, 1));

const all = products.flatMap((p) => p.stores).filter((s) => s.store !== "tambo");
console.log(`Listo: ${all.filter((s) => s.id).length} de ${all.length} con id (${all.filter((s) => s.id === null).length} ya no existen en la tienda)`);
