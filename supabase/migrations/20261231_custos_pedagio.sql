-- Aba Custos: pedágio (fatura do Sem Parar) e sugestão de placa com o motivo.
-- Só tabelas e colunas novas. Leitura e escrita só para o papel "gestor".
begin;

create table public.custo_faturas_pedagio (
  numero text primary key, fechamento date not null, valor numeric(12,2) not null,
  importado_em timestamptz not null default now(), importado_por uuid default privado.meu_id()
);
create table public.custo_pedagios (
  id bigint generated always as identity primary key,
  fatura text not null references public.custo_faturas_pedagio on delete cascade,
  seq int not null, placa text,
  tipo text not null check (tipo in ('passagem', 'mensalidade', 'outro')),
  em timestamptz not null,
  concessionaria text, praca text, categoria int,   -- vazios para veículo de fora da frota
  valor numeric(12,2) not null,
  unique (fatura, seq)
);
create index on public.custo_pedagios (em);

alter table public.custo_abastecimentos add column sugestao text, add column sugestao_motivo text;
alter table public.custo_pecas add column sugestao text, add column sugestao_motivo text;

alter table public.custo_faturas_pedagio enable row level security;
alter table public.custo_pedagios enable row level security;
create policy custo_faturas_ped_gestor on public.custo_faturas_pedagio for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
create policy custo_pedagios_gestor on public.custo_pedagios for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
revoke all on public.custo_faturas_pedagio, public.custo_pedagios from anon, authenticated;
grant select, insert, update on public.custo_faturas_pedagio, public.custo_pedagios to authenticated;

-- Grava a fatura inteira ou nada; fatura repetida é pulada.
create function public.custos_gravar_pedagio(p jsonb) returns int
language plpgsql security invoker set search_path to '' as $$
declare f jsonb; novas int := 0;
begin
  for f in select * from jsonb_array_elements(p) loop
    insert into public.custo_faturas_pedagio (numero, fechamento, valor)
    values (f->>'numero', (f->>'fechamento')::date, (f->>'valor')::numeric) on conflict (numero) do nothing;
    if not found then continue; end if;
    novas := novas + 1;
    insert into public.custo_pedagios (fatura, seq, placa, tipo, em, concessionaria, praca, categoria, valor)
    select f->>'numero', l.seq, l.placa, l.tipo, l.em, l.concessionaria, l.praca, l.categoria, l.valor
      from jsonb_to_recordset(f->'linhas') as l(seq int, placa text, tipo text, em timestamptz, concessionaria text, praca text, categoria int, valor numeric);
  end loop;
  return novas;
end $$;
revoke all on function public.custos_gravar_pedagio(jsonb) from public, anon;
grant execute on function public.custos_gravar_pedagio(jsonb) to authenticated;

commit;
