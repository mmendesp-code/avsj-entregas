-- Conferente e contagem às cegas (Marcelo, 31/12/2026). Rodar depois de 20261231_carga_saida_volta.sql.
-- Quem pesa e separa não confere: sai o operador, entra o conferente. O motorista da carga confere na falta dele.
begin;
alter table public.pessoas drop constraint pessoas_papel_check, add constraint pessoas_papel_check check (papel in ('motorista', 'vendedor', 'gestor', 'logistica', 'operador', 'conferente', 'tv'));
do $x$ declare p text; f text; begin
  foreach p in array array['privado.carga_do_patio(bigint)', 'public.carga_situacao(bigint[])', 'public.carregar_lista()', 'public.volta_lista()', 'public.volta_conferir(bigint, jsonb)'] loop
    f := pg_get_functiondef(p::regprocedure);
    if position('''operador''' in f) = 0 then raise exception '% diferente do esperado', p; end if;
    execute replace(f, '''operador''', '''conferente''');
  end loop; end $x$;
create or replace function privado.conferencia_cega() returns boolean language sql immutable set search_path to '' as $$ select true $$;
commit;
