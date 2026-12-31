-- Só no banco do TREINO: limpa as posições quando o treino é zerado (chamada por treino_zerar()).
create or replace function public.treino_zerar_mapa() returns void language sql security definer set search_path to '' as $$
  delete from public.posicoes where true; delete from public.rota_gps where true; $$;
revoke all on function public.treino_zerar_mapa() from public, anon, authenticated;
