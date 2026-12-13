-- Horas de las comidas (calendario tipo agenda) y micronutrientes de los alimentos.
--
-- * families.slot_times: hora por defecto de cada franja ("HH:MM"), configurable por los padres.
--   Las franjas que falten usan DEFAULT_SLOT_TIMES de src/lib/meal-times.ts.
-- * meals.time / meal_series.time: hora propia de una comida (o de toda su recurrencia). null = la
--   hora por defecto de su franja. Se mueve desde el calendario sin cambiar la franja.
-- * foods.micros_100g: vitaminas, minerales y fibra por 100 g, en el mismo estado que kcal_100g.
--   Claves y unidades en src/lib/micros.ts (MICROS). Claves ausentes = sin dato. Los alimentos del
--   catálogo vienen del seed (supabase/data/micros.mjs); los propios quedan en null.

alter table families
  add column slot_times jsonb not null default '{}'::jsonb
    check (jsonb_typeof(slot_times) = 'object');

alter table meals add column time time;
alter table meal_series add column time time;

alter table foods add column micros_100g jsonb
  check (micros_100g is null or jsonb_typeof(micros_100g) = 'object');
