-- Sem digitar número de nota no app (Marcelo, 01/01/2027: "tire informar nota do app").
-- O pedido conta como faturado quando o Velis mostra 103. O número entra depois, só se o XML for importado.
-- Rodar antes de publicar a página. Exige 20261231_carga_saida_volta, _conferente, _parcial e 20270101_liberado_k2.
begin;
alter table public.entregas add column faturado_em timestamptz;
comment on column public.entregas.faturado_em is 'Quando o app viu o pedido faturado no Velis (103). Quem manda é pedidos_velis: ninguém escreve aqui à mão';

-- Vale o que está em pedidos_velis, mesmo que alguém tente gravar outra coisa. Na nova tentativa de entrega, vale o que veio da original.
create function privado.entrega_faturada() returns trigger language plpgsql security definer set search_path to '' as $$
declare antes timestamptz := case when tg_op = 'UPDATE' then old.faturado_em end;
begin
  if new.velis_pedido_id is null then
    if tg_op = 'UPDATE' then new.faturado_em := case when old.velis_pedido_id is null then antes end; elsif new.reentrega_de is null then new.faturado_em := null; end if;
    return new;
  end if;
  new.faturado_em := case when exists (select 1 from public.pedidos_velis v where v.id = new.velis_pedido_id and v.status_aprovacao = 103) then coalesce(antes, now()) end;
  -- a placa do caminhão nessa hora é a que deve estar na nota: se trocar depois, o Romaneio avisa antes do MDF-e
  if new.chave_nfe is null and new.nota_k2 is null and (antes is null) <> (new.faturado_em is null) then
    new.placa_nota := case when new.faturado_em is not null then (select c.placa from public.cargas c where c.id = new.carga_id) end;
  end if;
  return new;
end $$;
create trigger entregas_faturada before insert or update of faturado_em, velis_pedido_id on public.entregas for each row execute function privado.entrega_faturada();

create function privado.pedido_faturado() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  update public.entregas set faturado_em = now() where velis_pedido_id = new.id and (faturado_em is not null) <> (new.status_aprovacao is not distinct from 103);
  return null;
end $$;
create trigger pedidos_velis_faturado after update of status_aprovacao on public.pedidos_velis for each row when (old.status_aprovacao is distinct from new.status_aprovacao) execute function privado.pedido_faturado();

-- O número que chega pelo XML vai junto para a nova tentativa de entrega do mesmo pedido
create function privado.nota_na_reentrega() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  update public.entregas set nota_k2 = new.nota_k2, emissao = new.emissao, placa_nota = coalesce(placa_nota, new.placa_nota) where reentrega_de = new.id and nota_k2 is null;
  return null;
end $$;
create trigger entregas_nota_reentrega after update of nota_k2 on public.entregas for each row when (old.nota_k2 is null and new.nota_k2 is not null) execute function privado.nota_na_reentrega();
revoke all on function privado.entrega_faturada(), privado.pedido_faturado(), privado.nota_na_reentrega() from public, anon, authenticated;

-- Trava da saída, entregar de novo e sobra do parcial: aceitam o pedido faturado, mesmo sem o número
do $x$
declare r record; d text;
begin
  for r in select * from (values
    ('privado.carga_travas(bigint)', 'where e.nota_k2 is null and e.chave_nfe is null', 'where e.nota_k2 is null and e.chave_nfe is null and e.faturado_em is null'),
    ('privado.volta_destinar(bigint, text, uuid)', $a$if e.nota_k2 is null then raise exception 'Este pedido ainda não tem nota. Informe em Pode faturar antes de entregar de novo'$a$, $a$if e.nota_k2 is null and e.faturado_em is null then raise exception 'O Velis ainda não mostra este pedido faturado. Gere a nota no K2 antes de entregar de novo'$a$),
    ('privado.volta_destinar(bigint, text, uuid)', 'volumes, valor, reentrega_de)', 'volumes, valor, reentrega_de, faturado_em)'),
    ('privado.volta_destinar(bigint, text, uuid)', 'end, e.id returning id into novo', 'end, e.id, e.faturado_em returning id into novo'),
    ('public.volta_conferir(bigint, jsonb)', $a$e.status = 'parcial' and e.nota_k2 is not null and$a$, $a$e.status = 'parcial' and (e.nota_k2 is not null or e.faturado_em is not null) and$a$)
  ) t(f, de, para) loop
    d := pg_get_functiondef(r.f::regprocedure);
    if length(d) - length(replace(d, r.de, '')) <> length(r.de) then raise exception '% diferente do esperado: %', r.f, r.de; end if;
    execute replace(d, r.de, r.para);
  end loop;
end $x$;

-- Os que já estavam faturados
update public.entregas e set faturado_em = now() where e.faturado_em is null and exists (select 1 from public.pedidos_velis v where v.id = e.velis_pedido_id and v.status_aprovacao = 103);
commit;
