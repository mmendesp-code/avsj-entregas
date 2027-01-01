-- Faturamento em dois passos: liberar o pedido no K2 (sem esperar a carga) e, depois, gerar as notas no romaneio do K2.
-- "Liberado" é só uma marca no app: nada é gravado no K2. Só acrescenta, então o app anterior continua funcionando.
begin;

alter table public.pesagens add column liberado_k2_em timestamptz,
  add column liberado_k2_por uuid references public.pessoas(id) on delete set null,
  add column liberado_k2_marca text;
comment on column public.pesagens.liberado_k2_marca is 'Retrato dos itens (quantidade, peso e complemento) quando o pedido foi liberado no K2. Se mudar, o app pede para acertar no K2.';

create function privado.marca_k2(p_pedido bigint) returns text language sql stable security definer set search_path to '' as $$
  select md5(coalesce(string_agg(concat_ws('|', t.chave, trim_scale(t.qtd), trim_scale(w.peso_kg), coalesce(w.complemento, t.obs)), E'\n' order by t.chave), ''))
  from public.pedidos_velis v cross join lateral privado.itens_pedido(v.itens) t
  left join public.pesagem_itens w on w.pedido_id = v.id and w.chave = t.chave and w.qtd_pedido = t.qtd
  where v.id = p_pedido $$;
revoke all on function privado.marca_k2(bigint) from public, anon, authenticated;

create function public.faturar_liberado_k2(p_pedido bigint, p_liberado boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); sit text;
begin
  perform privado.pedido_aberto(p_pedido);
  if p_liberado is null then raise exception 'Diga se o pedido foi liberado'; end if;
  if p_liberado then
    select x->>'situacao' into sit from jsonb_array_elements(privado.pedidos_abertos(false, false)) x where (x->>'id')::bigint = p_pedido;
    if sit is null or sit not in ('livre', 'pesado') then raise exception 'Este pedido ainda não está pronto para liberar'; end if;
    perform privado.exigir_pix(p_pedido);
  end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set liberado_k2_em = case when p_liberado then now() end, liberado_k2_por = case when p_liberado then eu end,
    liberado_k2_marca = case when p_liberado then privado.marca_k2(p_pedido) end, reservado_em = null, reservado_por = null, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, case when p_liberado then 'liberado_k2' else 'liberado_k2_desfeito' end, eu);
end $$;
revoke all on function public.faturar_liberado_k2(bigint, boolean) from public, anon;
grant execute on function public.faturar_liberado_k2(bigint, boolean) to authenticated;

create or replace function public.faturar_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('gestor', 'logistica');
  return jsonb_build_object('pedidos', privado.pedidos_abertos(false, true),
    'k2', (select coalesce(jsonb_object_agg(s.pedido_id, case when s.liberado_k2_marca = privado.marca_k2(s.pedido_id) then 'liberado' else 'mudou' end), '{}'::jsonb)
      from public.pesagens s join public.pedidos_velis v on v.id = s.pedido_id
      where s.liberado_k2_em is not null and s.nota_k2 is null and v.status_aprovacao = 102 and v.sumiu_em is null),
    'lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_velis_auto'));
end $$;

commit;
