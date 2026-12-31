-- Vendedor: retira a mercadoria com o motorista e registra a entrega ao cliente.
-- São os únicos registros que ele faz, e só pelas funções abaixo (não há política de escrita para vendedor em entregas).
-- A situação continua "pendente" enquanto a mercadoria está com ele: ainda não chegou ao cliente.
alter table public.entregas add column if not exists retirada_em timestamptz,
  add column if not exists retirada_por uuid references public.pessoas(id) on delete set null,
  add column if not exists retirada_nome text;
comment on column public.entregas.retirada_em is 'Quando o vendedor retirou a mercadoria com o motorista; nulo = segue com o motorista';
create index if not exists entregas_retirada_por_idx on public.entregas (retirada_por) where retirada_por is not null;

-- O que está com o vendedor sai da mão do motorista (vale também para marcação antiga que chega depois, sem sinal)
alter policy entregas_motorista_upd on public.entregas
  using (privado.sou_motorista_da_carga(carga_id) and retirada_em is null)
  with check (privado.sou_motorista_da_carga(carga_id) and retirada_em is null and retirada_por is null);

-- E não muda de carga até o vendedor desfazer a retirada
create or replace function privado.proteger_retirada() returns trigger language plpgsql set search_path to '' as $$
begin
  raise exception 'A mercadoria % está com o vendedor %. Ele precisa desfazer a retirada antes', coalesce('da nota ' || old.nota_k2, 'do pedido ' || old.pedido_k2, ''), coalesce(old.retirada_nome, '') using errcode = 'P0001';
end $$;
drop trigger if exists entregas_retirada_carga on public.entregas;
create trigger entregas_retirada_carga before update of carga_id on public.entregas for each row
  when (old.retirada_em is not null and new.carga_id is distinct from old.carga_id) execute function privado.proteger_retirada();

create or replace function privado.vendedor_entregas(p_ids bigint[]) returns setof public.entregas
 language plpgsql security definer set search_path to '' as $$
declare n int := (select count(distinct i) from unnest(p_ids) i);
begin
  perform privado.exigir_papel('vendedor');
  if n = 0 or n > 50 then raise exception 'Escolha as entregas'; end if;
  perform 1 from public.entregas e where e.id = any(p_ids) order by e.id for update;
  if (select count(*) from public.entregas e where e.id = any(p_ids) and privado.pode_ver_entrega(e)) <> n then raise exception 'Esta entrega não é de um cliente seu'; end if;
  return query select * from public.entregas e where e.id = any(p_ids) order by e.id;
end $$;

create or replace function public.vendedor_retirar(p_ids bigint[], p_em timestamptz default now()) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); meu_nome text; e public.entregas; c public.cargas;
begin
  select nome into meu_nome from public.pessoas where id = eu;
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por = eu then continue; end if; -- repetição da fila do celular
    if e.retirada_em is not null then raise exception 'Esta mercadoria já está com %', coalesce(e.retirada_nome, 'outro vendedor'); end if;
    if e.status not in ('pendente', 'retornar') then raise exception 'O motorista já registrou esta entrega. Atualize a tela'; end if;
    select * into c from public.cargas where id = e.carga_id;
    if not found then raise exception 'Esta entrega ainda não está em uma carga'; end if;
    if c.data > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'Esta carga só sai em %', to_char(c.data, 'DD/MM'); end if;
    update public.entregas set retirada_em = least(p_em, now()), retirada_por = eu, retirada_nome = meu_nome where id = e.id;
    insert into public.entrega_eventos (entrega_id, status, marcado_em, por) values (e.id, 'retirada_vendedor', least(p_em, now()), eu);
  end loop;
end $$;

create or replace function public.vendedor_entregar(p_ids bigint[], p_em timestamptz default now(), p_recebeu text default null) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas; q text := left(nullif(trim(p_recebeu), ''), 80);
begin
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu then raise exception 'Registre antes a retirada da mercadoria com o motorista'; end if;
    if e.status = 'entregue' then continue; end if;
    if e.status not in ('pendente', 'retornar') then raise exception 'Esta entrega já foi registrada. Atualize a tela'; end if;
    update public.entregas set status = 'entregue', marcado_em = least(p_em, now()), marcado_por = eu, motivo_id = null, observacao = 'Recebido por ' || q,
      devolucao = null, peso_devolvido_kg = null, latitude = null, longitude = null where id = e.id;
  end loop;
end $$;

-- Toque errado: a entrega volta a "com o vendedor" (até 24 h) e a retirada volta para o motorista
create or replace function public.vendedor_desfazer(p_ids bigint[]) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas;
begin
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu then raise exception 'Esta mercadoria não está com você'; end if;
    if e.status = 'entregue' then
      if e.marcado_em < now() - interval '24 hours' then raise exception 'Passou de 24 horas. Peça a correção à logística'; end if;
      update public.entregas set status = 'pendente', marcado_em = null, marcado_por = eu, observacao = null where id = e.id;
    else
      update public.entregas set retirada_em = null, retirada_por = null, retirada_nome = null where id = e.id;
      insert into public.entrega_eventos (entrega_id, status, marcado_em, por) values (e.id, 'retirada_desfeita', now(), eu);
    end if;
  end loop;
end $$;

-- A rota inteira do motorista, nas cargas que levam clientes do vendedor. Das paradas dos outros vendedores
-- saem só cliente, cidade, ordem e situação: sem valor, telefone, endereço, nota ou motivo (decisão do Marcelo, 31/12/2026).
create or replace function public.vendedor_cargas() returns jsonb
 language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('vendedor');
  return coalesce((
    with cs as (select c.* from public.cargas c where c.data >= (now() at time zone 'America/Sao_Paulo')::date - 15 and privado.carga_tem_entrega_visivel(c.id)),
      ps as (select e.carga_id, e.cliente_id, min(coalesce(e.ordem, 9999)) as ordem, min(e.id) as id, max(e.marcado_em) as em, bool_or(privado.pode_ver_entrega(e)) as minha,
          array_agg(distinct case when e.retirada_em is not null and e.status in ('pendente', 'retornar') then 'com_vendedor' else e.status end) as st
        from public.entregas e where e.carga_id in (select id from cs) group by e.carga_id, e.cliente_id, case when e.cliente_id is null then e.id end)
    select jsonb_object_agg(c.id, jsonb_build_object('data', c.data, 'placa', c.placa, 'regiao', c.regiao, 'motorista', m.nome, 'saiu_em', c.saiu_em,
      'paradas', (select jsonb_agg(jsonb_build_object('cliente_id', case when p.minha then p.cliente_id end, 'cliente', coalesce(k.nome, 'Cliente'), 'cidade', k.cidade, 'minha', p.minha, 'em', p.em,
          'status', case when cardinality(p.st) = 1 then p.st[1] when 'pendente' = any(p.st) then 'pendente' when 'retornar' = any(p.st) then 'retornar' when 'com_vendedor' = any(p.st) then 'com_vendedor' else 'parcial' end) order by p.ordem, p.id)
        from ps p left join public.clientes k on k.id = p.cliente_id where p.carga_id = c.id)))
    from cs c left join public.pessoas m on m.id = c.motorista_id), '{}'::jsonb);
end $$;

revoke all on function privado.proteger_retirada(), privado.vendedor_entregas(bigint[]) from public, anon, authenticated;
revoke all on function public.vendedor_retirar(bigint[], timestamptz), public.vendedor_entregar(bigint[], timestamptz, text), public.vendedor_desfazer(bigint[]), public.vendedor_cargas() from public, anon;
grant execute on function public.vendedor_retirar(bigint[], timestamptz), public.vendedor_entregar(bigint[], timestamptz, text), public.vendedor_desfazer(bigint[]), public.vendedor_cargas() to authenticated;
