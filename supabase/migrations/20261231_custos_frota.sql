-- Aba Custos: abastecimentos e peças por placa, lidos das notas de entrada (XML).
-- Só tabelas novas; nada do que já existe muda. Leitura e escrita só para o papel "gestor".
begin;

create table public.custo_notas (
  chave text primary key check (chave ~ '^[0-9]{44}$'),
  nota text not null, emissao date not null,
  fornecedor text, cnpj text,
  tipo text not null check (tipo in ('posto', 'pecas')),
  valor numeric(12,2) not null,
  importado_em timestamptz not null default now(),
  importado_por uuid default privado.meu_id()
);

create table public.custo_abastecimentos (
  id bigint generated always as identity primary key,
  chave text not null references public.custo_notas on delete cascade,
  seq int not null, cupom text,
  em timestamptz not null, so_data boolean not null default false,
  placa_lida text,            -- como foi digitada na bomba
  placa text,                 -- corrigida; nula = não identificada; fora de veiculos = outro veículo
  km_lido int, km int,        -- km nulo = ilegível, não entra na conta
  litros numeric(10,3),       -- nulo = nota da quinzena, que não separa por abastecimento
  valor numeric(12,2),
  combustivel text, motorista text,
  conferido boolean not null default false,
  unique (chave, seq)
);
create index on public.custo_abastecimentos (em);

create table public.custo_pecas (
  id bigint generated always as identity primary key,
  chave text not null references public.custo_notas on delete cascade,
  n_item int not null, em date not null,
  placa_lida text, placa text,
  descricao text, quantidade numeric(12,3), valor numeric(12,2) not null,
  conferido boolean not null default false,
  unique (chave, n_item)
);
create index on public.custo_pecas (em);

alter table public.custo_notas enable row level security;
alter table public.custo_abastecimentos enable row level security;
alter table public.custo_pecas enable row level security;
create policy custo_notas_gestor on public.custo_notas for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
create policy custo_abast_gestor on public.custo_abastecimentos for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
create policy custo_pecas_gestor on public.custo_pecas for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
revoke all on public.custo_notas, public.custo_abastecimentos, public.custo_pecas from anon, authenticated;
grant select, insert, update on public.custo_notas, public.custo_abastecimentos, public.custo_pecas to authenticated;

-- Grava tudo ou nada; nota que já está no banco é pulada inteira (a chave da NF-e é única).
create function public.custos_gravar(p jsonb) returns int
language plpgsql security invoker set search_path to '' as $$
declare n jsonb; novas int := 0;
begin
  for n in select * from jsonb_array_elements(p) loop
    insert into public.custo_notas (chave, nota, emissao, fornecedor, cnpj, tipo, valor)
    values (n->>'chave', n->>'nota', (n->>'emissao')::date, n->>'fornecedor', n->>'cnpj', n->>'tipo', (n->>'valor')::numeric)
    on conflict (chave) do nothing;
    if not found then continue; end if;
    novas := novas + 1;
    insert into public.custo_abastecimentos (chave, seq, cupom, em, so_data, placa_lida, placa, km_lido, km, litros, valor, combustivel, motorista)
    select n->>'chave', a.seq, a.cupom, a.em, a.so_data, a.placa_lida, a.placa, a.km_lido, a.km, a.litros, a.valor, a.combustivel, a.motorista
      from jsonb_to_recordset(coalesce(n->'abastecimentos', '[]')) as a(seq int, cupom text, em timestamptz, so_data boolean, placa_lida text, placa text, km_lido int, km int, litros numeric, valor numeric, combustivel text, motorista text);
    insert into public.custo_pecas (chave, n_item, em, placa_lida, placa, descricao, quantidade, valor)
    select n->>'chave', i.n_item, (n->>'emissao')::date, i.placa_lida, i.placa, i.descricao, i.quantidade, i.valor
      from jsonb_to_recordset(coalesce(n->'pecas', '[]')) as i(n_item int, placa_lida text, placa text, descricao text, quantidade numeric, valor numeric);
  end loop;
  return novas;
end $$;
revoke all on function public.custos_gravar(jsonb) from public, anon;
grant execute on function public.custos_gravar(jsonb) to authenticated;

commit;
