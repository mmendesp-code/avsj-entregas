-- Corte da Avícola (Marcelo, 02/01/2027): "o corte de pedidos de avicola é as 17h com possibilidade de autorização para faturar se for necessário pedidos
-- que entrarem após esse horário". Autoriza gestor ou logística, com nome e hora. Até as 17h de um dia útil o pedido fatura no dia e sai no dia útil seguinte;
-- depois das 17h (ou em dia sem expediente) fatura no próximo dia útil. Só Avícola: a Santa Massa tem o próprio corte. Rodar nos dois bancos antes do app.js.
alter table public.pesagens add column if not exists corte_ok_em timestamptz, add column if not exists corte_ok_por uuid references public.pessoas(id) on delete set null;

-- Feriado nacional de data fixa, a mesma lista do app.js (FERIADO_FIXO)
create or replace function privado.dia_util(d date) returns boolean language sql immutable set search_path to '' as $$
  select extract(isodow from d) < 6 and to_char(d, 'MM-DD') not in ('01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25') $$;
create or replace function privado.util_seguinte(d date) returns date language sql immutable set search_path to '' as $$
  select min(d + n) from generate_series(1, 15) n where privado.dia_util(d + n) $$;
create or replace function privado.fatura_em(entrou timestamp, autorizado boolean) returns date language sql immutable set search_path to '' as $$
  select case when autorizado or privado.dia_util(entrou::date) and date_trunc('minute', entrou)::time <= '17:00' then entrou::date else privado.util_seguinte(entrou::date) end $$;

-- Pedidos em aberto que entraram depois do corte: { id: {fatura_em, sai_em, segurado, parado (entrou em dia sem expediente), ok_em, ok_por} }
create or replace function privado.corte_lista(agora timestamp default (now() at time zone 'America/Sao_Paulo')) returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_object_agg(t.id, jsonb_build_object('fatura_em', t.fat, 'sai_em', privado.util_seguinte(t.fat), 'segurado', t.ok_em is null and t.fat > agora::date, 'parado', not privado.dia_util(t.dia), 'ok_em', t.ok_em, 'ok_por', t.ok_por)), '{}'::jsonb)
  from (select v.id, v.enviado_em::date as dia, s.corte_ok_em as ok_em, (select nome from public.pessoas where id = s.corte_ok_por) as ok_por, privado.fatura_em(v.enviado_em, s.corte_ok_em is not null) as fat
    from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id
    where v.status_aprovacao = 102 and v.sumiu_em is null and v.enviado_em >= agora - interval '7 days' and privado.fatura_em(v.enviado_em, false) > v.enviado_em::date) t $$;

create or replace function privado.exigir_corte(p_pedido bigint) returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if exists (select 1 from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id where v.id = p_pedido and s.corte_ok_em is null
      and privado.fatura_em(v.enviado_em, false) > (now() at time zone 'America/Sao_Paulo')::date) then
    raise exception 'Este pedido passou do corte das 17h. Autorize antes de faturar'; end if;
end $$;

create or replace function public.corte_autorizar(p_pedido bigint, p_autorizar boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); v public.pedidos_velis;
begin
  v := privado.pedido_aberto(p_pedido);
  if p_autorizar is null then raise exception 'Diga se o pedido foi autorizado'; end if;
  if privado.fatura_em(v.enviado_em, false) = v.enviado_em::date then raise exception 'Este pedido entrou antes do corte e não precisa de autorização'; end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  if p_autorizar then
    update public.pesagens set corte_ok_em = now(), corte_ok_por = eu, atualizado_em = now() where pedido_id = p_pedido and corte_ok_em is null;
  else
    if exists (select 1 from public.pesagens where pedido_id = p_pedido and liberado_k2_em is not null) then raise exception 'Este pedido já foi marcado como liberado no K2. Desfaça essa marca antes'; end if;
    update public.pesagens set corte_ok_em = null, corte_ok_por = null, atualizado_em = now() where pedido_id = p_pedido and corte_ok_em is not null;
  end if;
  if found then insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, case when p_autorizar then 'corte_autorizado' else 'corte_desfeito' end, eu); end if;
end $$;

revoke all on function privado.corte_lista(timestamp), privado.exigir_corte(bigint), public.corte_autorizar(bigint, boolean) from public, anon;
grant execute on function public.corte_autorizar(bigint, boolean) to authenticated, service_role;

do $x$ declare r record; d text; begin
  for r in select * from (values
      ('public.faturar_lista()', $a$    'lido_em', (select$a$, $a$    'corte', privado.corte_lista(),
    'lido_em', (select$a$),
      ('public.faturar_reservar(bigint, boolean)', $a$if p_reservar then perform privado.exigir_pix(p_pedido); end if;$a$, $a$if p_reservar then perform privado.exigir_pix(p_pedido); perform privado.exigir_corte(p_pedido); end if;$a$),
      ('public.faturar_liberado_k2(bigint, boolean)', $a$    perform privado.exigir_pix(p_pedido);$a$, $a$    perform privado.exigir_pix(p_pedido); perform privado.exigir_corte(p_pedido);$a$)) as t(f, de, para) loop
    d := pg_get_functiondef(r.f::regprocedure);
    if position(r.para in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, r.de, ''))) <> length(r.de) then raise exception '% diferente do esperado', r.f; end if;
    execute replace(d, r.de, r.para);
  end loop; end $x$;
