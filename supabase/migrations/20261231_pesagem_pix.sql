-- Pedido com Pix: pesa normalmente e só libera para faturar depois de alguém da gestão ou do faturamento marcar o Pix como pago.
-- (Marcelo, 31/12/2026: o Pix só é feito depois de pesar, porque o valor final depende do peso.)
begin;

alter table public.pesagens add column pix_pago_em timestamptz, add column pix_pago_por uuid references public.pessoas(id) on delete set null;

create or replace function privado.obs_pix(t text) returns boolean language sql immutable set search_path to '' as $$ select coalesce(t ~* '\ypix\y', false) $$;

-- "aguardando pix" deixa de segurar a pesagem; qualquer outro aviso na mesma observação continua valendo
create or replace function privado.obs_alerta(t text) returns int language sql immutable set search_path to '' as $$
  select case when s ~* 'aguardando|reservar|mandar quando|cancelar|vou levar|vai retirar|(para|pra) (segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|amanh|[0-9]{1,2}/[0-9])|(segunda|ter[cç]a|quarta|quinta|sexta)-feira' then 1
              when s ~* 'acrescentar|incluir|complement' then 2 else 0 end
  from (select regexp_replace(t, 'aguardando\s+(o\s+|a\s+)?((pagamento|pagto|pgto|comprovante|confirma[cç][aã]o)\s+)?(do\s+|no\s+|via\s+|por\s+|em\s+|de\s+)?pix\y', 'pix', 'gi') as s) x $$;

create or replace function privado.exigir_pix(p_pedido bigint) returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if exists (select 1 from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id where v.id = p_pedido and privado.obs_pix(v.obs) and s.pix_pago_em is null) then
    raise exception 'Falta o Pix deste pedido. Marque como pago antes de faturar'; end if;
end $$;

create or replace function privado.pedidos_abertos(so_pesaveis boolean, com_obs boolean) returns jsonb language sql stable security definer set search_path to '' as $$
  with p as (
    select v.*, s.status, s.liberado_em, s.reservado_em, s.reservado_por, s.concluido_em, s.pix_pago_em, privado.obs_alerta(v.obs) as alerta, privado.obs_pix(v.obs) as tem_pix
    from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id
    where v.status_aprovacao = 102 and v.sumiu_em is null and s.nota_k2 is null and v.cliente_velis_id is not null
      and v.enviado_em >= (now() at time zone 'America/Sao_Paulo') - interval '7 days'),
  i as (
    select p.id, t.ord, t.pesavel, t.chave, t.qtd, w.confirmado and w.qtd_pedido = t.qtd as ok,
      jsonb_build_object('chave', t.chave, 'codigo', t.codigo, 'descricao', t.descricao, 'unidade', t.unidade, 'qtd', t.qtd, 'pesavel', t.pesavel,
        'obs', t.obs, 'obs_produto', case when com_obs then t.obs_produto end,
        'peso', case when w.qtd_pedido = t.qtd then w.peso_kg end, 'complemento', case when w.qtd_pedido = t.qtd then w.complemento end,
        'ok', coalesce(w.confirmado and w.qtd_pedido = t.qtd, false), 'mudou', coalesce(w.qtd_pedido <> t.qtd, false)) as j
    from p cross join lateral privado.itens_pedido(p.itens) t
    left join public.pesagem_itens w on w.pedido_id = p.id and w.chave = t.chave),
  a as (select id, count(*) filter (where pesavel) as np, count(*) filter (where not pesavel) as nn, bool_and(coalesce(ok, false)) filter (where pesavel) as tudo_ok,
      jsonb_agg(j order by ord) filter (where pesavel or not so_pesaveis) as itens from i group by id)
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'numero', p.id_erp, 'enviado_em', p.enviado_em, 'cliente', p.cliente_nome, 'cnpj', p.cnpj, 'cidade', p.cidade, 'uf', p.uf,
      'obs', case when com_obs then nullif(p.obs, '') end, 'alerta', p.alerta, 'liberado', p.liberado_em is not null, 'pesaveis', a.np, 'outros', a.nn, 'itens', a.itens,
      'concluido_em', p.concluido_em,
      'pix', case when com_obs and p.tem_pix then case when p.pix_pago_em is null then 'falta' else 'pago' end end,
      'reservado_por', case when p.reservado_em > now() - interval '30 minutes' then (select nome from public.pessoas where id = p.reservado_por) end,
      'reserva_minha', coalesce(p.reservado_por = privado.meu_id() and p.reservado_em > now() - interval '30 minutes', false),
      'situacao', case
        when a.np = 0 then case when p.alerta > 0 and p.liberado_em is null then 'conferir' else 'livre' end
        when p.status = 'pesado' and a.tudo_ok then 'pesado'
        when p.status = 'pesado' then 'mudou'
        when p.alerta = 1 and p.liberado_em is null then 'conferir'
        when p.status = 'pesando' then 'pesando' else 'aguardando' end) order by p.enviado_em), '[]'::jsonb)
  from p join a on a.id = p.id where not so_pesaveis or a.np > 0 $$;

create or replace function public.faturar_reservar(p_pedido bigint, p_reservar boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); s public.pesagens;
begin
  perform privado.pedido_aberto(p_pedido);
  if p_reservar then perform privado.exigir_pix(p_pedido); end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  select * into s from public.pesagens where pedido_id = p_pedido;
  if s.reservado_em > now() - interval '30 minutes' and s.reservado_por is distinct from eu then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set reservado_em = case when p_reservar then now() end, reservado_por = case when p_reservar then eu end, atualizado_em = now() where pedido_id = p_pedido;
end $$;

create or replace function public.faturar_informar_nota(p_pedido bigint, p_nota text) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); n text := regexp_replace(coalesce(p_nota, ''), '\D', '', 'g'); sit text;
begin
  perform privado.pedido_aberto(p_pedido);
  if length(n) not between 4 and 9 then raise exception 'Escreva o número da nota do K2'; end if;
  select x->>'situacao' into sit from jsonb_array_elements(privado.pedidos_abertos(false, false)) x where (x->>'id')::bigint = p_pedido;
  if sit is null or sit not in ('livre', 'pesado') then raise exception 'Este pedido ainda não está pronto para faturar'; end if;
  perform privado.exigir_pix(p_pedido);
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set nota_k2 = n, faturado_em = now(), faturado_por = eu, reservado_em = null, reservado_por = null, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, detalhe, por) values (p_pedido, 'nota_informada', jsonb_build_object('nota', n), eu);
end $$;

-- reabrir a pesagem muda o valor final: o Pix precisa ser conferido de novo
create or replace function public.pesagem_reabrir(p_pedido bigint) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('operador', 'gestor', 'logistica');
begin
  perform privado.pedido_aberto(p_pedido);
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then
    raise exception 'O faturamento já está com este pedido. Fale com quem está faturando'; end if;
  update public.pesagens set status = 'pesando', concluido_em = null, concluido_por = null, pix_pago_em = null, pix_pago_por = null, atualizado_em = now() where pedido_id = p_pedido and status = 'pesado';
  if not found then raise exception 'Este pedido não está pesado'; end if;
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, 'reaberta', eu);
end $$;

create or replace function public.faturar_pix(p_pedido bigint, p_pago boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); v public.pedidos_velis; sit text;
begin
  v := privado.pedido_aberto(p_pedido);
  if not privado.obs_pix(v.obs) then raise exception 'Este pedido não fala de Pix na observação'; end if;
  if p_pago is null then raise exception 'Diga se o Pix foi pago'; end if;
  if p_pago then
    select x->>'situacao' into sit from jsonb_array_elements(privado.pedidos_abertos(false, false)) x where (x->>'id')::bigint = p_pedido;
    if sit is null or sit not in ('livre', 'pesado') then raise exception 'Pese o pedido antes: o valor do Pix depende do peso'; end if;
  end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set pix_pago_em = case when p_pago then now() end, pix_pago_por = case when p_pago then eu end,
    reservado_em = case when p_pago then reservado_em end, reservado_por = case when p_pago then reservado_por end, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, case when p_pago then 'pix_pago' else 'pix_desfeito' end, eu);
end $$;
revoke execute on function public.faturar_pix(bigint, boolean) from public, anon;
grant execute on function public.faturar_pix(bigint, boolean) to authenticated;

commit;
