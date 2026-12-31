-- Lista das não entregas e recusas registradas sem foto, para o gerente revisar (Marcelo, 31/12/2026).
-- Rodar depois de 20261231_vendedor_recusa_foto.sql. A tela só chama com CONFIG semFotoRevisao: true.
-- A fonte é o histórico (entrega_eventos): desfazer ou refazer a marcação não apaga o registro sem foto.
-- Uma parada com várias notas conta uma vez: mesma pessoa e mesma hora.
create table public.sem_foto_revisoes (
  por uuid not null references public.pessoas(id) on delete cascade,
  marcado_em timestamptz not null,
  revisado_por uuid references public.pessoas(id) on delete set null,
  revisado_em timestamptz not null default now(),
  primary key (por, marcado_em));
alter table public.sem_foto_revisoes enable row level security; -- sem policy: só pelas funções abaixo
revoke all on public.sem_foto_revisoes from anon, authenticated;

create function public.sem_foto_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare r jsonb;
begin
  perform privado.exigir_papel('gestor');
  with ev as (
    select v.por, v.marcado_em, bool_or(coalesce(v.observacao, '') like 'Sem foto: %') as sem, min(v.observacao) as obs, min(v.motivo_id) as motivo,
      min(c.nome) as cliente, min(c.cidade) as cidade, min(e.id) as entrega
    from public.entrega_eventos v join public.entregas e on e.id = v.entrega_id left join public.clientes c on c.id = e.cliente_id
    where v.status = 'nao_entregue' and v.por is not null and v.marcado_em is not null group by v.por, v.marcado_em)
  select jsonb_build_object(
    'pessoas', coalesce((select jsonb_agg(x order by x.sem_foto desc, x.nome) from (
      select p.nome, p.papel, count(*) filter (where ev.sem) as sem_foto, count(*) as total from ev join public.pessoas p on p.id = ev.por
      where ev.marcado_em > now() - interval '30 days' group by p.id, p.nome, p.papel having bool_or(ev.sem)) x), '[]'),
    'lista', coalesce((select jsonb_agg(y order by y.revisado_em is not null, y.marcado_em desc) from (
      select ev.por, ev.marcado_em, p.nome, p.papel, ev.cliente, ev.cidade, ev.entrega, ev.obs, m.descricao as motivo, r.revisado_em, q.nome as revisado_por
      from ev join public.pessoas p on p.id = ev.por left join public.motivos m on m.id = ev.motivo
      left join public.sem_foto_revisoes r on r.por = ev.por and r.marcado_em = ev.marcado_em left join public.pessoas q on q.id = r.revisado_por
      where ev.sem and (r.por is null or ev.marcado_em > now() - interval '30 days')) y), '[]')) into r;
  return r;
end $$;

create function public.sem_foto_revisar(p_por uuid, p_marcado_em timestamptz, p_revisada boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor');
begin
  if not exists (select 1 from public.entrega_eventos where por = p_por and marcado_em = p_marcado_em and observacao like 'Sem foto: %') then raise exception 'Registro não encontrado. Atualize a tela'; end if;
  if p_revisada then insert into public.sem_foto_revisoes (por, marcado_em, revisado_por) values (p_por, p_marcado_em, eu) on conflict do nothing;
  else delete from public.sem_foto_revisoes where por = p_por and marcado_em = p_marcado_em; end if;
end $$;
revoke all on function public.sem_foto_lista(), public.sem_foto_revisar(uuid, timestamptz, boolean) from public, anon;
grant execute on function public.sem_foto_lista(), public.sem_foto_revisar(uuid, timestamptz, boolean) to authenticated;
