-- Pruebas de permisos (RLS) de los precios y los productos elegidos para la lista de compras.
--
-- Uso (sobre una base DESECHABLE con las migraciones aplicadas; todo corre en una transacción que
-- termina en ROLLBACK, pero aun así no lo apuntes a datos reales):
--   docker exec -i <contenedor db> psql -v ON_ERROR_STOP=1 -q -U supabase_admin -d postgres < supabase/tests/shopping_rls.sql
-- Si algo falla, psql se detiene con "FALLO: ..." y el resto no se ejecuta.

\set ON_ERROR_STOP on
\o /dev/null
begin;

create function public.t_expect_err(stmt text, expected text) returns void language plpgsql as $$
declare ok boolean := false;
begin
  begin
    execute stmt;
  exception when others then
    if sqlerrm like '%' || expected || '%' then ok := true;
    else raise exception 'FALLO: error inesperado "%" (se esperaba "%") en: %', sqlerrm, expected, stmt;
    end if;
  end;
  if not ok then raise exception 'FALLO: se esperaba el error "%" en: %', expected, stmt; end if;
end $$;

create function public.t_expect_count(stmt text, n int, label text) returns void language plpgsql as $$
declare c int;
begin
  execute 'select count(*) from (' || stmt || ') s' into c;
  if c <> n then raise exception 'FALLO: % -> se esperaban % filas y hay %', label, n, c; end if;
end $$;
grant execute on function public.t_expect_err(text, text), public.t_expect_count(text, int, text) to public;

-- Familia 1: A (padre) y B (hijo). Familia 2: C (padre).
\set A '''d2000000-0000-0000-0000-00000000000a'''
\set B '''d2000000-0000-0000-0000-00000000000b'''
\set C '''d2000000-0000-0000-0000-00000000000c'''
\set F1 '''e2000000-0000-0000-0000-000000000001'''
\set F2 '''e2000000-0000-0000-0000-000000000002'''

insert into auth.users (id, email) values (:A, 'a@shop.test'), (:B, 'b@shop.test'), (:C, 'c@shop.test');
insert into families (id, name) values (:F1, 'Familia 1'), (:F2, 'Familia 2');
update profiles set family_id = :F1, role = 'parent' where id = :A;
update profiles set family_id = :F1, role = 'child' where id = :B;
update profiles set family_id = :F2, role = 'parent' where id = :C;

select id as rice from foods where key = 'rice' \gset

-- Precios guardados por el servidor (service role).
insert into store_prices (store, sku, day, price, list_price) values
  ('plazavea', 't-1', current_date - 2, 4.00, null),
  ('plazavea', 't-1', current_date - 1, 5.00, 5.50),
  ('plazavea', 't-1', current_date, 6.00, null),
  ('wong', 't-1', current_date, 9.00, null);

\echo '== Los precios: todos los ven, nadie con cuenta los escribe'
select set_config('request.jwt.claim.sub', :B, true) \gset
set local role authenticated;
select t_expect_count('select 1 from store_prices where sku = ''t-1''', 4, 'B ve los precios');
select t_expect_err('insert into store_prices (store, sku, day, price) values (''wong'', ''t-2'', current_date, 1)', 'permission denied');
select t_expect_err('update store_prices set price = 1 where sku = ''t-1''', 'permission denied');
select t_expect_err('delete from store_prices where sku = ''t-1''', 'permission denied');
select t_expect_count('select 1 from price_stats(''plazavea'', array[''t-1''], current_date - 30) where avg_price = 5.00 and min_price = 4.00 and max_price = 6.00 and days = 3 and first_price = 4.00 and first_day = current_date - 2', 1, 'resumen de precios');
select t_expect_count('select 1 from price_stats(''plazavea'', array[''t-1''], current_date - 1) where days = 2 and avg_price = 5.50', 1, 'resumen desde una fecha');
reset role;
select t_expect_err('insert into store_prices (store, sku, day, price) values (''tambo'', ''x'', current_date, 1)', 'store_prices_store_check');
select t_expect_err('insert into store_prices (store, sku, day, price) values (''wong'', ''x'', current_date, 0)', 'store_prices_price_check');

\echo '== Productos elegidos: cualquier integrante elige para su familia'
select set_config('request.jwt.claim.sub', :B, true) \gset
set local role authenticated;
insert into shopping_choices (food_id, store, sku) values (:'rice', 'plazavea', 't-1');
select t_expect_count('select 1 from shopping_choices where family_id = ' || quote_literal(:F1) || ' and updated_by = ' || quote_literal(:B), 1, 'B eligió para la familia 1');
select t_expect_err('insert into shopping_choices (family_id, food_id, store, sku) values (' || quote_literal(:F2) || ', ' || quote_literal(:'rice') || ', ''wong'', ''x'')', 'row-level security');
select t_expect_err('insert into shopping_choices (food_id, store, sku) values (' || quote_literal(:'rice') || ', ''tambo'', ''x'')', 'shopping_choices_store_check');
reset role;

select set_config('request.jwt.claim.sub', :A, true) \gset
set local role authenticated;
update shopping_choices set sku = 't-9' where food_id = :'rice' and store = 'plazavea';
select t_expect_count('select 1 from shopping_choices where sku = ''t-9''', 1, 'A cambia lo que eligió B');
select t_expect_err('update shopping_choices set family_id = ' || quote_literal(:F2), 'row-level security');
reset role;

\echo '== Otra familia no ve ni toca lo elegido'
select set_config('request.jwt.claim.sub', :C, true) \gset
set local role authenticated;
select t_expect_count('select 1 from shopping_choices', 0, 'C no ve lo de la familia 1');
update shopping_choices set sku = 'hack';
delete from shopping_choices;
reset role;
select t_expect_count('select 1 from shopping_choices where family_id = ' || quote_literal(:F1) || ' and sku = ''t-9''', 1, 'C no pudo cambiarlo ni borrarlo');

\echo '== Borrar'
select set_config('request.jwt.claim.sub', :B, true) \gset
set local role authenticated;
delete from shopping_choices where food_id = :'rice';
select t_expect_count('select 1 from shopping_choices', 0, 'B borró la elección');
reset role;

rollback;
\o
\echo 'TODAS LAS PRUEBAS PASARON'
