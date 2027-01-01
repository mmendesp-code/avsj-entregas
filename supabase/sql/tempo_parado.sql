-- Tempo parado em cada local (pedido do Marcelo, 31/12/2026).
-- Base: o toque do motorista. No cliente, "Cheguei no cliente" até a marcação da entrega; fora dele, "Outra parada" até "Voltei à rota";
-- almoço, "Saí para almoçar" até "Voltei do almoço" (não obrigatório). O app nunca completa uma hora que faltou.
-- O GPS (mapa_entregadores.sql) só confere e aponta parada sem registro. Trecho sem sinal nunca é contado como parada.
-- Rodar junto e DEPOIS de mapa_entregadores.sql, que cria as tabelas e chama privado.posicoes_limpar(), criada aqui. Pode rodar de novo.
create table if not exists public.paradas_rota (
  id uuid primary key, -- criado no celular: mandar duas vezes não duplica
  carga_id bigint not null references public.cargas(id) on delete cascade,
  tipo text not null check (tipo in ('cliente', 'almoco', 'abastecimento', 'descanso', 'transito', 'veiculo', 'posto_fiscal', 'outro')),
  entregas bigint[] not null default '{}', obs text check (length(obs) <= 200),
  inicio timestamptz not null, fim timestamptz check (fim >= inicio), -- no cliente, o fim vem da marcação da entrega
  origem text not null default 'toque' check (origem in ('toque', 'pergunta')), -- pergunta: o GPS viu parado e o app perguntou
  desfeita_em timestamptz, por uuid references public.pessoas(id) on delete set null, registrado_em timestamptz not null default now(),
  check ((tipo = 'cliente') = (cardinality(entregas) > 0))
);
create index if not exists paradas_rota_carga on public.paradas_rota (carga_id, inicio);
-- Resumo do que o GPS viu, guardado quando as posições são apagadas
create table if not exists public.paradas_gps (carga_id bigint primary key references public.cargas(id) on delete cascade, resumo jsonb not null, em timestamptz not null default now());
alter table public.paradas_rota enable row level security;
alter table public.paradas_gps enable row level security;
revoke all on public.paradas_rota, public.paradas_gps from anon, authenticated;
grant select on public.paradas_rota to authenticated;
drop policy if exists paradas_rota_motorista on public.paradas_rota;
create policy paradas_rota_motorista on public.paradas_rota for select to authenticated using (
  privado.meu_papel() = 'motorista' and exists (select 1 from public.cargas c where c.id = carga_id and c.motorista_id = privado.meu_id()));

-- Por quantos dias o resumo do GPS fica guardado. Prazo provisório, a decidir pelo Marcelo.
create or replace function privado.paradas_gps_dias() returns int language sql immutable set search_path to '' as $$ select 30 $$;

-- p: {id, carga, tipo, inicio, fim, entregas[], obs, origem, desfeita}. O mesmo id completa a parada (fim) ou desfaz um toque errado.
create or replace function public.parada_registrar(p jsonb) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('motorista'); c public.cargas; ids bigint[];
begin
  select * into c from public.cargas where id = (p->>'carga')::bigint and motorista_id = eu;
  if not found then raise exception 'Esta carga não é sua' using errcode = '42501'; end if;
  if c.saiu_em is null then raise exception 'Registre primeiro a saída da empresa'; end if;
  if exists (select 1 from public.paradas_rota where id = (p->>'id')::uuid and carga_id <> c.id) then raise exception 'Parada de outra carga' using errcode = '42501'; end if;
  select coalesce(array_agg(e.id order by e.id), '{}') into ids from public.entregas e where e.carga_id = c.id and p->>'tipo' = 'cliente' and e.id in (select x::bigint from jsonb_array_elements_text(coalesce(p->'entregas', '[]')) x);
  if p->>'tipo' = 'cliente' and cardinality(ids) = 0 then raise exception 'Este cliente não está mais na sua carga'; end if;
  insert into public.paradas_rota as r (id, carga_id, tipo, entregas, obs, inicio, fim, origem, desfeita_em, por)
  values ((p->>'id')::uuid, c.id, p->>'tipo', ids, left(nullif(trim(p->>'obs'), ''), 200), (p->>'inicio')::timestamptz, case when p->>'tipo' <> 'cliente' then (p->>'fim')::timestamptz end, coalesce(p->>'origem', 'toque'), case when (p->>'desfeita')::boolean then now() end, eu)
  on conflict (id) do update set fim = coalesce(r.fim, excluded.fim), desfeita_em = coalesce(r.desfeita_em, excluded.desfeita_em);
end $$;

-- O que o GPS viu. pts: [{em, lat, lng, prec}] em ordem de hora. Parado = 5 min ou mais dentro de uns 100 m.
-- O celular parado manda um ponto a cada 2 min; intervalo maior que 5 min é falta de sinal: dentro de uma parada
-- (mesmo lugar antes e depois) entra em sem_min, separado; fora dela, vira um trecho em "vazios".
create or replace function privado.paradas_do_gps(pts jsonb, p_de timestamptz, p_ate timestamptz) returns jsonb language plpgsql immutable set search_path to '' as $$
declare em timestamptz[]; la float8[]; lo float8[]; pr float8[]; n int; i int := 1; j int; k int; u int; clat float8; clng float8; q int; sem float8; dur float8;
  paradas jsonb := '[]'; vazios jsonb := '[]';
begin
  select array_agg(x.em order by x.em), array_agg(x.lat order by x.em), array_agg(x.lng order by x.em), array_agg(coalesce(x.prec, 0) order by x.em) into em, la, lo, pr
    from jsonb_to_recordset(pts) x(em timestamptz, lat float8, lng float8, prec float8) where coalesce(x.prec, 0) <= 300; -- posição grosseira não serve para medir
  n := coalesce(cardinality(em), 0);
  if n = 0 then return jsonb_build_object('paradas', paradas, 'vazios', case when p_ate - p_de > interval '5 minutes' then jsonb_build_array(jsonb_build_object('de', p_de, 'ate', p_ate)) else vazios end); end if;
  if em[1] - p_de > interval '5 minutes' then vazios := vazios || jsonb_build_object('de', p_de, 'ate', em[1]); end if;
  while i <= n loop
    clat := la[i]; clng := lo[i]; q := 1; u := i; j := i + 1;
    while j <= n loop
      if privado.metros(clat, clng, la[j], lo[j]) <= greatest(100, least(pr[j], 200)) then k := j;
      elsif j < n and em[j + 1] - em[u] <= interval '5 minutes' and privado.metros(clat, clng, la[j + 1], lo[j + 1]) <= 100 then k := j + 1; -- um ponto solto fora do lugar é erro do GPS
      else exit; end if;
      u := k; q := q + 1; clat := clat + (la[k] - clat) / q; clng := clng + (lo[k] - clng) / q; j := k + 1;
    end loop;
    dur := extract(epoch from em[u] - em[i]) / 60;
    if dur >= 5 then
      select coalesce(sum(extract(epoch from em[g + 1] - em[g]) / 60), 0) into sem from generate_series(i, u - 1) g where em[g + 1] - em[g] > interval '5 minutes';
      paradas := paradas || jsonb_build_object('de', em[i], 'ate', em[u], 'min', round(dur - sem), 'sem_min', round(sem), 'lat', round(clat::numeric, 4), 'lng', round(clng::numeric, 4));
    else u := i; end if;
    if u < n and em[u + 1] - em[u] > interval '5 minutes' then vazios := vazios || jsonb_build_object('de', em[u], 'ate', em[u + 1]); end if;
    i := u + 1;
  end loop;
  if p_ate - em[n] > interval '5 minutes' then vazios := vazios || jsonb_build_object('de', em[n], 'ate', p_ate); end if;
  return jsonb_build_object('paradas', paradas, 'vazios', vazios);
end $$;
create or replace function privado.metros(a1 float8, o1 float8, a2 float8, o2 float8) returns float8 language sql immutable set search_path to '' as $$
  select 6371000 * sqrt(power(radians(o2 - o1) * cos(radians((a1 + a2) / 2)), 2) + power(radians(a2 - a1), 2)) $$;

create or replace function privado.paradas_gps_calc(p_carga bigint) returns jsonb language sql stable security definer set search_path to '' as $$
  select privado.paradas_do_gps((select jsonb_agg(jsonb_build_object('em', p.em, 'lat', p.lat, 'lng', p.lng, 'prec', p.precisao)) from public.posicoes p where p.carga_id = c.id), c.saiu_em,
      least(coalesce(g.encerrado_em, c.chegou_em, now()), now(), c.saiu_em + interval '14 hours'))
    || jsonb_build_object('simulado', exists (select 1 from public.posicoes p where p.carga_id = c.id and p.simulado))
  from public.cargas c left join public.rota_gps g on g.carga_id = c.id where c.id = p_carga and exists (select 1 from public.posicoes p where p.carga_id = c.id) $$;

-- As posições da viagem são apagadas juntas, 24 h depois da saída (nenhuma passa de 24 h); antes, fica guardado só o resumo das paradas.
create or replace function privado.posicoes_limpar() returns void language plpgsql security definer set search_path to '' as $$
begin
  insert into public.paradas_gps (carga_id, resumo)
    select c.id, privado.paradas_gps_calc(c.id) from public.cargas c where c.saiu_em < now() - interval '24 hours' and exists (select 1 from public.posicoes p where p.carga_id = c.id)
    on conflict (carga_id) do nothing;
  delete from public.posicoes p using public.cargas c where c.id = p.carga_id and c.saiu_em < now() - interval '24 hours';
  delete from public.paradas_gps g using public.cargas c where c.id = g.carga_id and c.saiu_em < now() - make_interval(days => privado.paradas_gps_dias());
end $$;

-- Só o gerente. Sem nome de motorista: a medida é do veículo e do local.
create or replace function public.tempos_viagens(p_data date) returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('gestor');
  perform privado.posicoes_limpar();
  return coalesce((select jsonb_agg(jsonb_build_object('carga', c.id, 'placa', c.placa, 'rota', coalesce(r.nome, c.regiao), 'saiu_em', c.saiu_em, 'chegou_em', c.chegou_em, 'agora', now(),
      'paradas', coalesce((select jsonb_agg(jsonb_build_object('tipo', p.tipo, 'obs', p.obs, 'inicio', p.inicio, 'origem', p.origem, 'cliente', k.nome, 'cidade', k.cidade,
          'fim', case when p.tipo = 'cliente' then m.em else p.fim end, 'status', m.status) order by p.inicio)
        from public.paradas_rota p
        left join lateral (select k.nome, k.cidade from public.entregas e join public.clientes k on k.id = e.cliente_id where e.id = any(p.entregas) limit 1) k on true
        -- saída do cliente = primeira marcação do motorista depois da chegada e antes de ele chegar de novo no mesmo cliente
        left join lateral (select v.marcado_em as em, v.status from public.entrega_eventos v where p.tipo = 'cliente' and v.entrega_id = any(p.entregas) and v.por = c.motorista_id and v.status in ('entregue', 'parcial', 'nao_entregue', 'retornar')
            and v.marcado_em >= p.inicio and not exists (select 1 from public.paradas_rota z where z.carga_id = c.id and z.desfeita_em is null and z.id <> p.id and z.entregas && p.entregas and z.inicio > p.inicio and z.inicio <= v.marcado_em)
            order by v.marcado_em limit 1) m on true
        where p.carga_id = c.id and p.desfeita_em is null), '[]'),
      'sem_chegada', coalesce((select jsonb_agg(jsonb_build_object('cliente', s.nome, 'cidade', s.cidade, 'marcou_em', s.em, 'status', s.status) order by s.em) from (
          select distinct on (coalesce(e.cliente_id, -e.id)) k.nome, k.cidade, v.marcado_em as em, v.status from public.entregas e join public.entrega_eventos v on v.entrega_id = e.id left join public.clientes k on k.id = e.cliente_id
          where e.carga_id = c.id and v.por = c.motorista_id and v.status in ('entregue', 'parcial', 'nao_entregue', 'retornar')
            and not exists (select 1 from public.paradas_rota z where z.carga_id = c.id and z.desfeita_em is null and e.id = any(z.entregas))
          order by coalesce(e.cliente_id, -e.id), v.marcado_em) s), '[]'),
      'gps', coalesce(privado.paradas_gps_calc(c.id), (select g.resumo from public.paradas_gps g where g.carga_id = c.id))) order by c.saiu_em)
    from public.cargas c left join public.rotas r on r.id = c.rota_id where c.data = p_data and c.saiu_em is not null), '[]');
end $$;

revoke all on function public.parada_registrar(jsonb), public.tempos_viagens(date) from public, anon;
grant execute on function public.parada_registrar(jsonb), public.tempos_viagens(date) to authenticated;
revoke all on function privado.paradas_gps_dias(), privado.paradas_do_gps(jsonb, timestamptz, timestamptz), privado.metros(float8, float8, float8, float8), privado.paradas_gps_calc(bigint), privado.posicoes_limpar() from public, anon, authenticated;
