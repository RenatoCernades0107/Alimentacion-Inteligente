// Genera supabase/seed.sql a partir de supabase/data/*.mjs
// Uso: node scripts/build-seed.mjs   (Node 22.18+ / 24: importa src/lib/nutrition.ts quitando los tipos)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { foods } from "../supabase/data/foods.mjs";
import { recipes } from "../supabase/data/recipes.mjs";
import { macros, nutrition } from "../supabase/data/nutrition.mjs";
import { micros } from "../supabase/data/micros.mjs";
import { kcalPerServing } from "../src/lib/nutrition.ts";

const q = (v) => (v === null || v === undefined ? "null" : `'${String(v).replaceAll("'", "''")}'`);
const arr = (a) => `array[${a.map(q).join(", ")}]::text[]`;
const recipeImg = (slug) => (existsSync(new URL(`../public/recipes/${slug}.jpg`, import.meta.url)) ? `/recipes/${slug}.jpg` : null);
const img = (name) => (name ? `https://www.themealdb.com/images/ingredients/${encodeURIComponent(name)}-small.png` : null);

const foodByKey = new Map(foods.map((f) => [f[0], f]));
const errors = [];
// Todo alimento del catálogo debe tener sus micros (supabase/data/micros.mjs).
for (const [key] of foods) if (!micros[key]) errors.push(`${key}: faltan los micros en supabase/data/micros.mjs`);

// Nutrición del alimento: [kcal por 100 g, gramos por unidad, gramos por ml] y macros por 100 g. Los
// alimentos que usan las recetas deben tenerla (si no, las kcal de la receta quedarían incompletas).
const nutritionOf = (key) => {
  const n = nutrition[key];
  const m = macros[key];
  return {
    kcal_100g: n?.[0] ?? null, g_per_unit: n?.[1] ?? null, g_per_ml: n?.[2] ?? null,
    protein_100g: m?.[0] ?? null, carbs_100g: m?.[1] ?? null, fat_100g: m?.[2] ?? null,
  };
};
const num = (v) => (v === null || v === undefined ? "null" : String(v));

let sql = "-- Generado por scripts/build-seed.mjs. No editar a mano.\n\n";

sql += "insert into foods (key, name_es, name_en, category, emoji, image_url, shelf_life_days, default_unit, aliases, kcal_100g, g_per_unit, g_per_ml, protein_100g, carbs_100g, fat_100g, micros_100g) values\n";
sql += foods
  .map(([key, es, en, cat, emoji, mealdb, days, unit, aliases]) => {
    const n = nutritionOf(key);
    return `  (${q(key)}, ${q(es)}, ${q(en)}, ${q(cat)}, ${q(emoji)}, ${q(img(mealdb))}, ${days}, ${q(unit)}, ${arr(aliases)}, ${num(n.kcal_100g)}, ${num(n.g_per_unit)}, ${num(n.g_per_ml ?? 1)}, ${num(n.protein_100g)}, ${num(n.carbs_100g)}, ${num(n.fat_100g)}, ${micros[key] ? `${q(JSON.stringify(micros[key]))}::jsonb` : "null"})`;
  })
  .join(",\n");
sql += "\non conflict (key) do update set name_es = excluded.name_es, name_en = excluded.name_en, category = excluded.category,\n";
sql += "  emoji = excluded.emoji, image_url = excluded.image_url, shelf_life_days = excluded.shelf_life_days,\n";
sql += "  default_unit = excluded.default_unit, aliases = excluded.aliases,\n";
sql += "  kcal_100g = excluded.kcal_100g, g_per_unit = excluded.g_per_unit, g_per_ml = excluded.g_per_ml,\n";
sql += "  protein_100g = excluded.protein_100g, carbs_100g = excluded.carbs_100g, fat_100g = excluded.fat_100g,\n";
sql += "  micros_100g = excluded.micros_100g;\n\n";

for (const r of recipes) {
  // kcal por porción: suma de los ingredientes obligatorios (en la unidad por defecto de cada alimento).
  const kcal = kcalPerServing(
    r.ing.map(([key, qty, opt]) => ({ quantity: qty, unit: foodByKey.get(key)?.[7] ?? null, optional: !!opt, food: nutritionOf(key) })),
    r.servings,
  );
  if (!kcal.complete) errors.push(`${r.slug}: falta la nutrición de algún ingrediente obligatorio`);

  sql += `insert into recipes (slug, country, name_es, name_en, description_es, description_en, emoji, image_url, meal_types, servings, time_minutes, source_url, steps_es, steps_en, kcal_per_serving, kcal_complete) values (\n`;
  sql += `  ${q(r.slug)}, ${q(r.country)}, ${q(r.es)}, ${q(r.en)}, ${q(r.descEs)}, ${q(r.descEn)}, ${q(r.emoji)}, ${q(recipeImg(r.slug))}, ${arr(r.meals)}, ${r.servings}, ${r.time ?? "null"}, ${q(r.source)},\n`;
  sql += `  ${arr(r.stepsEs)}, ${arr(r.stepsEn)}, ${kcal.kcal}, ${kcal.complete})\n`;
  sql += "on conflict (slug) do update set country = excluded.country, name_es = excluded.name_es, name_en = excluded.name_en,\n";
  sql += "  description_es = excluded.description_es, description_en = excluded.description_en, emoji = excluded.emoji,\n";
  // Una foto generada con IA (src/lib/dish-image.ts) no se pisa con null al volver a aplicar el seed.
  sql += "  image_url = coalesce(excluded.image_url, recipes.image_url),\n";
  sql += "  meal_types = excluded.meal_types, servings = excluded.servings, time_minutes = excluded.time_minutes,\n";
  sql += "  source_url = excluded.source_url, steps_es = excluded.steps_es, steps_en = excluded.steps_en,\n";
  sql += "  kcal_per_serving = excluded.kcal_per_serving, kcal_complete = excluded.kcal_complete;\n";
  sql += `delete from recipe_ingredients where recipe_id = (select id from recipes where slug = ${q(r.slug)});\n`;
  sql += "insert into recipe_ingredients (recipe_id, food_id, quantity, unit, optional)\n";
  sql += "select r.id, f.id, v.qty, f.default_unit, v.opt from (values\n";
  sql += r.ing
    .map(([key, qty, opt]) => {
      if (!foodByKey.has(key)) errors.push(`${r.slug}: ingrediente desconocido "${key}"`);
      return `  (${q(key)}, ${qty}::numeric, ${opt ? "true" : "false"})`;
    })
    .join(",\n");
  sql += `\n) as v(key, qty, opt)\njoin foods f on f.key = v.key\njoin recipes r on r.slug = ${q(r.slug)};\n\n`;
}

// Productos de supermercados peruanos (scripts/scrape-pe-stores.mjs).
const storeFile = new URL("../supabase/data/pe_store_products.json", import.meta.url);
const storeProducts = existsSync(storeFile) ? JSON.parse(readFileSync(storeFile, "utf8")) : [];
if (storeProducts.length) {
  sql += "delete from store_products where country = 'PE';\n";
  for (let i = 0; i < storeProducts.length; i += 200) {
    sql += "insert into store_products (country, name, brand, barcodes, quantity, unit, pack, image_url, food_id, stores, store_urls, store_ids)\n";
    sql += "select 'PE', v.name, v.brand, v.barcodes, v.quantity, v.unit, v.pack, v.image_url, f.id, v.stores, v.store_urls::jsonb, v.store_ids::jsonb from (values\n";
    sql += storeProducts
      .slice(i, i + 200)
      .map((p) => {
        if (!foodByKey.has(p.food)) errors.push(`producto "${p.name}": alimento desconocido "${p.food}"`);
        const urls = Object.fromEntries(p.stores.map((s) => [s.store, s.url]));
        // Id del producto en cada cadena, para consultar precios (scripts/resolve-store-ids.mjs).
        const ids = Object.fromEntries(p.stores.filter((s) => s.id).map((s) => [s.store, String(s.id)]));
        return `  (${q(p.name)}, ${q(p.brand)}, ${arr(p.barcodes)}, ${p.quantity ?? "null"}::numeric, ${q(p.unit)}, ${p.pack}, ${q(p.image)}, ${q(p.food)}, ${arr(p.stores.map((s) => s.store))}, ${q(JSON.stringify(urls))}, ${q(JSON.stringify(ids))})`;
      })
      .join(",\n");
    sql += "\n) as v(name, brand, barcodes, quantity, unit, pack, image_url, food_key, stores, store_urls, store_ids)\nleft join foods f on f.key = v.food_key;\n\n";
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

writeFileSync(new URL("../supabase/seed.sql", import.meta.url), sql);
console.log(`seed.sql: ${foods.length} alimentos, ${recipes.length} recetas (${recipes.filter((r) => r.country === "PE").length} PE / ${recipes.filter((r) => r.country === "US").length} US), ${storeProducts.length} productos de supermercados`);
