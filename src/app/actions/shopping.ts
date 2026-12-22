"use server";

import { requireMember } from "@/lib/session";
import { isPriceStore } from "@/lib/prices/pricing";
import { storeOptions, type StoreOption } from "@/lib/prices/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKU = /^[\w-]{1,40}$/;

export type OptionsResult = { ok: true; options: StoreOption[] } | { ok: false };

/** Productos de un alimento en una cadena con el precio de hoy (se guarda para el historial). */
export async function getStoreOptions(foodId: string, store: string): Promise<OptionsResult> {
  if (!UUID.test(foodId) || !isPriceStore(store)) return { ok: false };
  const { supabase } = await requireMember();
  try {
    return { ok: true, options: await storeOptions(supabase, store, foodId) };
  } catch (error) {
    console.error("[shopping] opciones", error);
    return { ok: false };
  }
}

/** Guarda el producto elegido para un alimento en una cadena (o lo quita con sku = null). */
export async function chooseProduct(foodId: string, store: string, sku: string | null): Promise<{ ok: boolean }> {
  if (!UUID.test(foodId) || !isPriceStore(store) || (sku !== null && !SKU.test(sku))) return { ok: false };
  const { supabase, family, user } = await requireMember();

  if (sku === null) {
    const { error } = await supabase.from("shopping_choices").delete().eq("family_id", family.id).eq("food_id", foodId).eq("store", store);
    return { ok: !error };
  }
  // Tiene que ser un producto de ese alimento en esa cadena.
  const { data: product } = await supabase.from("store_products").select("food_id").eq(`store_ids->>${store}`, sku).eq("food_id", foodId).limit(1).maybeSingle();
  if (!product) return { ok: false };

  const { error } = await supabase
    .from("shopping_choices")
    .upsert({ family_id: family.id, food_id: foodId, store, sku, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "family_id,food_id,store" });
  if (error) console.error("[shopping] elegir", error.message);
  return { ok: !error };
}
