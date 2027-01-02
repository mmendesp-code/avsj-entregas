-- Só no banco do treino, depois de supabase/migrations/20270102_corte_avicola.sql.
-- No treino todo dia tem expediente e nenhum pedido passa das 17h pelo relógio, para dar para treinar à noite e no fim de semana.
-- Um pedido da rodada (o sexto) chega sempre às 17h40, para treinar a autorização.
create or replace function privado.dia_util(d date) returns boolean language sql immutable set search_path to '' as $$ select true $$;
create or replace function privado.treino_corte() returns trigger language plpgsql set search_path to '' as $$
begin
  if new.id % 1000 = 6 then new.enviado_em := (now() at time zone 'America/Sao_Paulo')::date + time '17:40';
  elsif new.enviado_em::time >= '17:00' then new.enviado_em := new.enviado_em::date + time '16:00' + make_interval(secs => (new.id % 1000)::int); end if;
  return new;
end $$;
drop trigger if exists treino_corte on public.pedidos_velis;
create trigger treino_corte before insert on public.pedidos_velis for each row execute function privado.treino_corte();
