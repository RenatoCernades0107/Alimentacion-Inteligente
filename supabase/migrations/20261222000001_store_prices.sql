-- Precios de supermercados para la lista de compras (Plaza Vea, Wong, Tottus).
--
-- store_products.store_ids: id del producto en cada cadena ({"plazavea": "102315028", ...}), con el
--   que se consultan los precios. Tambo no tiene: no publica precios por producto.
-- store_prices: un precio por producto, cadena y día. Se guarda cada vez que la familia ve un
--   producto en su lista y el cron diario (/api/cron/prices) lo sigue actualizando para los elegidos.
--   Va por (cadena, id en la cadena) y no por store_products.id, que cambia al recargar el catálogo.
-- shopping_choices: el producto que la familia eligió para cada alimento en cada cadena.

alter table store_products add column store_ids jsonb not null default '{}';

create index store_products_food_idx on store_products (food_id);
create index store_products_plazavea_idx on store_products ((store_ids ->> 'plazavea'));
create index store_products_wong_idx on store_products ((store_ids ->> 'wong'));
create index store_products_tottus_idx on store_products ((store_ids ->> 'tottus'));

create table store_prices (
  store text not null check (store in ('plazavea', 'wong', 'tottus')),
  sku text not null check (char_length(sku) between 1 and 40),
  day date not null,
  price numeric(10, 2) not null check (price > 0),
  -- Precio sin descuento, si la tienda lo muestra tachado.
  list_price numeric(10, 2) check (list_price > 0),
  -- Se vende por peso ("Cebolla Roja x kg"): el precio es por kilo y se compra lo que se necesita.
  per_kg boolean not null default false,
  -- De a cuánto se pide lo que va por peso (Plaza Vea vende la cebolla de a 0.35 kg); null = 50 g.
  kg_step numeric(6, 3) check (kg_step > 0),
  primary key (store, sku, day)
);

alter table store_prices enable row level security;
revoke all on store_prices from anon, authenticated;
grant select on store_prices to authenticated;
grant all on store_prices to service_role;
-- Son precios públicos de las tiendas: cualquiera con cuenta los ve; solo el servidor los escribe.
create policy "precios: todos ven" on store_prices for select to authenticated using (true);

create table shopping_choices (
  family_id uuid not null default my_family_id() references families on delete cascade,
  food_id uuid not null references foods on delete cascade,
  store text not null check (store in ('plazavea', 'wong', 'tottus')),
  sku text not null check (char_length(sku) between 1 and 40),
  updated_by uuid default auth.uid() references profiles on delete set null,
  updated_at timestamptz not null default now(),
  primary key (family_id, food_id, store)
);
create index shopping_choices_store_sku_idx on shopping_choices (store, sku);

alter table shopping_choices enable row level security;
revoke all on shopping_choices from anon, authenticated;
grant select, insert, update, delete on shopping_choices to authenticated;
grant all on shopping_choices to service_role;
-- Cualquier integrante puede hacer las compras, así que cualquiera elige.
create policy "compras: familia ve" on shopping_choices for select to authenticated
  using (family_id = (select my_family_id()));
create policy "compras: familia elige" on shopping_choices for insert to authenticated
  with check (family_id = (select my_family_id()));
create policy "compras: familia cambia" on shopping_choices for update to authenticated
  using (family_id = (select my_family_id())) with check (family_id = (select my_family_id()));
create policy "compras: familia borra" on shopping_choices for delete to authenticated
  using (family_id = (select my_family_id()));

-- Resumen de los precios guardados de varios productos de una cadena desde una fecha.
create or replace function price_stats(p_store text, p_skus text[], p_since date)
returns table (sku text, avg_price numeric, min_price numeric, max_price numeric, days int, first_day date, first_price numeric)
language sql stable
set search_path = public
as $$
  select p.sku,
    round(avg(p.price), 2),
    min(p.price),
    max(p.price),
    count(*)::int,
    min(p.day),
    (array_agg(p.price order by p.day))[1]
  from store_prices p
  where p.store = p_store and p.sku = any (p_skus) and p.day >= p_since
  group by p.sku
$$;
