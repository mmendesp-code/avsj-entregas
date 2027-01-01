-- Mapa dos entregadores: posição do celular do motorista SÓ entre "Saí da empresa" e "Cheguei na empresa".
-- Ninguém lê a tabela direto; tudo passa pelas funções, que conferem o papel. Apaga sozinho 24 h depois da saída.
-- Rodar junto com tempo_parado.sql (logo depois), que guarda o resumo das paradas antes de apagar.
create table if not exists public.posicoes (
  id bigint generated always as identity primary key,
  carga_id bigint not null references public.cargas(id) on delete cascade,
  em timestamptz not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  precisao real, velocidade real, simulado boolean not null default false,
  unique (carga_id, em)
);
create index if not exists posicoes_em on public.posicoes (em);
create table if not exists public.rota_gps (
  carga_id bigint primary key references public.cargas(id) on delete cascade,
  pessoa_id uuid, ligado_em timestamptz not null default now(), encerrado_em timestamptz
);
alter table public.posicoes enable row level security;
alter table public.rota_gps enable row level security;
revoke all on public.posicoes, public.rota_gps from anon, authenticated;

-- Resposta: ligado=false manda o celular desligar o GPS; aguarde=true quando a saída ainda não chegou ao banco.
create or replace function public.posicao_enviar(p_carga bigint, p_pontos jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_eu uuid := privado.exigir_papel('motorista'); c public.cargas; v_fim timestamptz;
begin
  select * into c from public.cargas where id = p_carga and motorista_id = v_eu;
  if not found then return jsonb_build_object('ligado', false, 'motivo', 'outro_motorista'); end if;
  if c.saiu_em is null then return jsonb_build_object('ligado', true, 'aguarde', true); end if;
  if jsonb_typeof(p_pontos) <> 'array' or jsonb_array_length(p_pontos) > 1000 then raise exception 'Lista de pontos inválida' using errcode = 'P0001'; end if;
  select encerrado_em into v_fim from public.rota_gps where carga_id = p_carga;
  if v_fim is null and now() < c.saiu_em + interval '14 hours' then
    insert into public.rota_gps (carga_id, pessoa_id) values (p_carga, v_eu) on conflict do nothing;
  end if;
  insert into public.posicoes (carga_id, em, lat, lng, precisao, velocidade, simulado)
  select p_carga, x.em, x.lat, x.lng, x.prec, x.vel, coalesce(x.sim, false)
  from jsonb_to_recordset(p_pontos) as x(em timestamptz, lat float8, lng float8, prec real, vel real, sim boolean)
  where x.em between c.saiu_em - interval '1 minute' and least(now() + interval '2 minutes', c.saiu_em + interval '14 hours', coalesce(v_fim, 'infinity'))
    and c.saiu_em > now() - interval '24 hours'
  on conflict (carga_id, em) do nothing;
  perform privado.posicoes_limpar();
  if v_fim is not null then return jsonb_build_object('ligado', false, 'motivo', 'encerrada'); end if;
  if now() >= c.saiu_em + interval '14 hours' then return jsonb_build_object('ligado', false, 'motivo', 'prazo'); end if;
  return jsonb_build_object('ligado', true);
end $$;

create or replace function public.posicao_encerrar(p_carga bigint, p_em timestamptz default now()) returns void
language plpgsql security definer set search_path to '' as $$
declare v_eu uuid := privado.exigir_papel('motorista');
begin
  if not exists (select 1 from public.cargas where id = p_carga and motorista_id = v_eu) then raise exception 'Esta carga não é sua' using errcode = '42501'; end if;
  insert into public.rota_gps (carga_id, pessoa_id, encerrado_em) values (p_carga, v_eu, least(p_em, now()))
  on conflict (carga_id) do update set encerrado_em = coalesce(public.rota_gps.encerrado_em, excluded.encerrado_em);
end $$;

-- O que a TV recebe: placa, rota, progresso e posição, e as entregas que não deram certo (cliente, cidade, motivo e hora).
-- Sem nome de motorista, valor, endereço nem a observação escrita.
create or replace function public.posicoes_mapa() returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('gestor', 'logistica', 'tv');
  perform privado.posicoes_limpar();
  return jsonb_build_object('agora', now(), 'veiculos', coalesce((
    select jsonb_agg(jsonb_build_object('carga', c.id, 'placa', coalesce(c.placa, ''), 'rota', coalesce(r.nome, c.regiao, ''), 'saiu_em', c.saiu_em,
      'paradas', (select count(distinct coalesce(e.cliente_id::text, 'n' || e.id)) from public.entregas e where e.carga_id = c.id),
      'abertas', (select count(distinct coalesce(e.cliente_id::text, 'n' || e.id)) from public.entregas e where e.carga_id = c.id and e.status in ('pendente', 'retornar')),
      'gps', g.ligado_em is not null,
      'pos', (select jsonb_build_object('lat', p.lat, 'lng', p.lng, 'em', p.em, 'prec', p.precisao, 'vel', p.velocidade, 'sim', p.simulado) from public.posicoes p where p.carga_id = c.id order by p.em desc limit 1),
      'rastro', (select jsonb_agg(jsonb_build_array(p.lat, p.lng) order by p.em) from public.posicoes p where p.carga_id = c.id and p.em > now() - interval '40 minutes')
    ) order by c.placa)
    from public.cargas c left join public.rotas r on r.id = c.rota_id left join public.rota_gps g on g.carga_id = c.id
    where c.saiu_em > now() - interval '14 hours' and g.encerrado_em is null), '[]'::jsonb),
    -- uma linha por cliente; continua depois que o veículo volta, e sai se a nova tentativa der certo
    'falhas', coalesce((select jsonb_agg(to_jsonb(f) order by f.em desc) from (
      select distinct on (c.id, coalesce(e.cliente_id, -e.id)) c.id as carga, coalesce(c.placa, '') as placa, coalesce(k.nome, 'Cliente') as cliente, k.cidade, e.status, m.descricao as motivo, e.marcado_em as em, e.latitude as lat, e.longitude as lng
      from public.cargas c join public.entregas e on e.carga_id = c.id left join public.clientes k on k.id = e.cliente_id left join public.motivos m on m.id = e.motivo_id
      where c.saiu_em > now() - interval '14 hours' and e.status in ('nao_entregue', 'parcial', 'retornar')
      order by c.id, coalesce(e.cliente_id, -e.id), array_position(array['nao_entregue', 'parcial', 'retornar'], e.status::text), e.marcado_em desc) f), '[]'::jsonb));
end $$;

revoke all on function public.posicao_enviar(bigint, jsonb), public.posicao_encerrar(bigint, timestamptz), public.posicoes_mapa() from public, anon;
grant execute on function public.posicao_enviar(bigint, jsonb), public.posicao_encerrar(bigint, timestamptz), public.posicoes_mapa() to authenticated;
