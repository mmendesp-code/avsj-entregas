-- Só no banco do TREINO: limpa as posições quando o treino é zerado (chamada por treino_zerar()).
create or replace function public.treino_zerar_mapa() returns void language sql security definer set search_path to '' as $$
  delete from public.posicoes where true; delete from public.rota_gps where true;
  delete from public.paradas_rota where true; delete from public.paradas_gps where true; $$;
revoke all on function public.treino_zerar_mapa() from public, anon, authenticated;

-- Viagem inventada para mostrar a tela "Tempo parado". Nada é gravado: os pontos são montados na hora e passam pela mesma conta do GPS.
create or replace function public.treino_tempos_exemplo() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare d timestamptz := date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'; t timestamptz; pts jsonb := '[]'; s record; la float8 := -23.180; lo float8 := -45.884;
begin
  perform privado.exigir_papel('gestor');
  if to_regclass('privado.treino') is null then raise exception 'Só para o banco do treino'; end if;
  t := d + interval '7 hours';
  -- viagem: minutos rodando até o ponto, minutos parado nele e, dentro da parada, de que minuto a que minuto o celular ficou sem sinal
  for s in select * from (values (1, 45, -23.026, -45.555, 24, 0, 0), (2, 20, -22.925, -45.462, 18, 0, 0), (3, 25, -22.809, -45.192, 31, 6, 25), (4, 15, -22.731, -45.125, 22, 0, 0), (5, 12, -22.690, -45.030, 62, 0, 0), (6, 18, -22.576, -44.962, 16, 0, 0)) v(n, roda, lat, lng, para, s1, s2) order by n loop
    pts := pts || (select jsonb_agg(jsonb_build_object('em', t + g * interval '30 seconds', 'lat', la + (s.lat - la) * g / (s.roda * 2), 'lng', lo + (s.lng - lo) * g / (s.roda * 2), 'prec', 12)) from generate_series(0, s.roda * 2 - 1) g);
    t := t + make_interval(mins => s.roda);
    pts := pts || (select jsonb_agg(jsonb_build_object('em', t + g * interval '2 minutes', 'lat', s.lat + (g % 3) * 0.0001, 'lng', s.lng - (g % 2) * 0.0001, 'prec', 15)) from generate_series(0, s.para / 2) g where s.s2 = 0 or g * 2 not between s.s1 and s.s2);
    t := t + make_interval(mins => s.para); la := s.lat; lo := s.lng;
  end loop;
  return jsonb_build_object('exemplo', true, 'placa', 'EXEMPLO', 'rota', 'Cruzeiro', 'saiu_em', d + interval '7 hours', 'chegou_em', t + interval '3 minutes', 'agora', now(),
    'paradas', jsonb_build_array(
      jsonb_build_object('tipo', 'cliente', 'cliente', 'CLIENTE INVENTADO A', 'cidade', 'TAUBATE', 'inicio', d + interval '7 hours 46 minutes', 'fim', d + interval '8 hours 8 minutes', 'status', 'entregue', 'origem', 'toque'),
      jsonb_build_object('tipo', 'abastecimento', 'inicio', d + interval '8 hours 30 minutes', 'fim', d + interval '8 hours 46 minutes', 'origem', 'toque'),
      jsonb_build_object('tipo', 'cliente', 'cliente', 'CLIENTE INVENTADO B', 'cidade', 'GUARATINGUETA', 'inicio', d + interval '9 hours 13 minutes', 'fim', d + interval '9 hours 27 minutes', 'status', 'nao_entregue', 'origem', 'toque'),
      jsonb_build_object('tipo', 'almoco', 'inicio', d + interval '10 hours 33 minutes', 'fim', d + interval '11 hours 34 minutes', 'origem', 'toque')),
    'sem_chegada', jsonb_build_array(jsonb_build_object('cliente', 'CLIENTE INVENTADO C', 'cidade', 'CRUZEIRO', 'marcou_em', d + interval '12 hours', 'status', 'entregue')),
    'gps', privado.paradas_do_gps(pts, d + interval '7 hours', t + interval '3 minutes') || '{"simulado": true}');
end $$;
revoke all on function public.treino_tempos_exemplo() from public, anon;
grant execute on function public.treino_tempos_exemplo() to authenticated;
