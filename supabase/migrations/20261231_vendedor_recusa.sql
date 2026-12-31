-- Vendedor registra a recusa do cliente, com os mesmos motivos e foto do motorista, e diz com quem ficou a mercadoria (pedido do Marcelo, 31/12/2026).
-- Rodar depois de 20261231_vendedor_retirada.sql.
alter table public.entregas add column if not exists devolucao_com text check (devolucao_com in ('vendedor', 'motorista', 'empresa'));
comment on column public.entregas.devolucao_com is 'Recusa registrada pelo vendedor: com quem está a mercadoria que voltou';

create or replace function public.vendedor_recusa(p_ids bigint[], p_em timestamptz, p_motivo int, p_obs text, p_foto text, p_com text) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas; m public.motivos; d jsonb;
begin
  select * into m from public.motivos where id = p_motivo and ativo;
  if not found then raise exception 'Escolha o motivo'; end if;
  if m.exige_foto and p_foto is null then raise exception 'Esse motivo pede uma foto do local'; end if;
  if p_foto is not null and not coalesce(split_part(p_foto, '/', 1) = any(p_ids::text[]), false) then raise exception 'Foto de outra entrega'; end if;
  if p_com is null or p_com not in ('vendedor', 'motorista', 'empresa') then raise exception 'Diga com quem ficou a mercadoria'; end if;
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu then raise exception 'Registre antes a retirada da mercadoria com o motorista'; end if;
    if e.status = 'nao_entregue' and e.marcado_por = eu then continue; end if; -- repetição da fila do celular
    if e.status not in ('pendente', 'retornar') then raise exception 'Esta entrega já foi registrada. Atualize a tela'; end if;
    -- volta a nota inteira, no mesmo formato da marcação do motorista
    select jsonb_agg(jsonb_build_object('n_item', i.n_item, 'codigo', i.codigo, 'descricao', i.descricao, 'unidade', i.unidade, 'qtd_nota', coalesce(i.quantidade, 0), 'qtd', coalesce(i.quantidade, 0),
      'kg', case when upper(trim(i.unidade)) = 'KG' then i.quantidade else i.peso_kg end) order by i.n_item) into d from public.entrega_itens i where i.entrega_id = e.id;
    update public.entregas set status = 'nao_entregue', marcado_em = least(p_em, now()), marcado_por = eu, motivo_id = m.id, observacao = left(nullif(trim(p_obs), ''), 500), foto_path = p_foto,
      devolucao = d, peso_devolvido_kg = (select sum((x->>'kg')::numeric) from jsonb_array_elements(d) x), devolucao_com = p_com, latitude = null, longitude = null where id = e.id;
  end loop;
end $$;

-- A mercadoria recusada que estava com o vendedor foi para o motorista ou para a empresa
create or replace function public.vendedor_devolveu(p_ids bigint[], p_com text) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas;
begin
  if p_com is null or p_com not in ('motorista', 'empresa') then raise exception 'Diga para quem você devolveu a mercadoria'; end if;
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu or e.status <> 'nao_entregue' or e.devolucao_com is null then raise exception 'Esta mercadoria não está com você'; end if;
    if e.devolucao_com = p_com then continue; end if;
    if e.devolucao_com <> 'vendedor' then raise exception 'A devolução desta mercadoria já foi registrada'; end if;
    update public.entregas set devolucao_com = p_com where id = e.id;
    insert into public.entrega_eventos (entrega_id, status, marcado_em, por) values (e.id, 'devolvida_' || p_com, now(), eu);
  end loop;
end $$;

-- Toque errado: agora também desfaz a recusa (até 24 h)
create or replace function public.vendedor_desfazer(p_ids bigint[]) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas;
begin
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu then raise exception 'Esta mercadoria não está com você'; end if;
    if e.status in ('entregue', 'nao_entregue') then
      if e.marcado_em < now() - interval '24 hours' then raise exception 'Passou de 24 horas. Peça a correção à logística'; end if;
      update public.entregas set status = 'pendente', marcado_em = null, marcado_por = eu, observacao = null, motivo_id = null, foto_path = null, devolucao = null, peso_devolvido_kg = null, devolucao_com = null where id = e.id;
    else
      update public.entregas set retirada_em = null, retirada_por = null, retirada_nome = null where id = e.id;
      insert into public.entrega_eventos (entrega_id, status, marcado_em, por) values (e.id, 'retirada_desfeita', now(), eu);
    end if;
  end loop;
end $$;

-- Quem registrou a recusa não recebe aviso da própria marcação
create or replace function privado.gerar_avisos() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status in ('nao_entregue','parcial') and old.status is distinct from new.status then
    insert into public.avisos (entrega_id, pessoa_id, canal)
    select new.id, p.id, 'app' from public.pessoas p
     where p.ativo and p.recebe_avisos and p.aviso_app and not (p.papel = 'vendedor' and p.id is not distinct from new.marcado_por) and (
       (p.papel in ('gestor','logistica') and exists (select 1 from public.pessoa_empresas pe where pe.pessoa_id = p.id and pe.empresa_id = new.empresa_id))
       or (p.papel = 'vendedor' and (p.id = new.vendedor_id or exists (
             select 1 from public.carteira k where k.cliente_id = new.cliente_id and k.empresa_id = new.empresa_id and k.vendedor_id = p.id))));
  end if;
  return new;
end $$;

-- Foto: o vendedor só envia para a entrega que está com ele
create policy fotos_ins_vendedor on storage.objects for insert to authenticated with check (
  bucket_id = 'fotos-entregas' and privado.meu_papel() = 'vendedor' and exists (select 1 from public.entregas e where e.id::text = (storage.foldername(name))[1] and e.retirada_por = privado.meu_id()));

revoke all on function public.vendedor_recusa(bigint[], timestamptz, int, text, text, text), public.vendedor_devolveu(bigint[], text) from public, anon;
grant execute on function public.vendedor_recusa(bigint[], timestamptz, int, text, text, text), public.vendedor_devolveu(bigint[], text) to authenticated;
