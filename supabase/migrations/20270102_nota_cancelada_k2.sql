-- Nota cancelada no K2: o cancelamento não chega ao Velis (teste de 01/01/2027), que segue mostrando o pedido como faturado.
-- A gestão marca aqui e a saída volta a travar até alguém marcar que já há nota nova. Nada é gravado no K2 nem no Velis.
-- Rodar antes de ligar notaCancelada em CONFIG. Só acrescenta: o app anterior continua funcionando. Exige 20270101_faturado_sem_numero.
begin;
alter table public.entregas add column nota_cancelada_em timestamptz, add column nota_cancelada_por uuid references public.pessoas(id) on delete set null,
  add column nota_nova_em timestamptz, add column nota_nova_por uuid references public.pessoas(id) on delete set null;
comment on column public.entregas.nota_cancelada_em is 'Quando a gestão avisou que a nota foi cancelada no K2. Vale até nota_nova_em ser preenchido';

-- Ninguém grava estas colunas direto, só pela função
create function privado.proteger_nota_cancelada() returns trigger language plpgsql set search_path to '' as $$
begin
  if current_user = 'authenticated' and (new.nota_cancelada_em, new.nota_cancelada_por, new.nota_nova_em, new.nota_nova_por)
      is distinct from (old.nota_cancelada_em, old.nota_cancelada_por, old.nota_nova_em, old.nota_nova_por) then
    raise exception 'Use o botão Nota cancelada no K2'; end if;
  return new;
end $$;
create trigger entregas_nota_cancelada before update on public.entregas for each row execute function privado.proteger_nota_cancelada();
revoke all on function privado.proteger_nota_cancelada() from public, anon, authenticated;

-- p_cancelada: true = a nota foi cancelada no K2; false = já tem nota nova (ou foi marcada por engano)
create function public.entrega_nota_cancelada(p_entrega bigint, p_cancelada boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); e public.entregas; ja boolean;
begin
  select * into e from public.entregas where id = p_entrega and empresa_id in (select privado.minhas_empresas()) for update;
  if not found then raise exception 'Entrega não encontrada'; end if;
  if e.empresa_id <> 1 then raise exception 'Só vale para nota da Avícola, feita no K2'; end if;
  if e.status not in ('pendente', 'retornar') or e.retirada_em is not null then raise exception 'Esta mercadoria já foi entregue, retirada ou marcada. Resolva em Volta ou com a logística'; end if;
  if exists (select 1 from public.cargas c where c.id = e.carga_id and c.saiu_em is not null) then raise exception 'O caminhão já saiu da empresa. Ligue para o motorista'; end if;
  ja := e.nota_cancelada_em is not null and e.nota_nova_em is null;
  if p_cancelada is null or p_cancelada = ja then return; end if;
  if p_cancelada then
    if e.nota_k2 is null and e.chave_nfe is null and e.faturado_em is null then raise exception 'Este pedido ainda não tem nota'; end if;
    update public.entregas set nota_cancelada_em = clock_timestamp(), nota_cancelada_por = eu, nota_nova_em = null, nota_nova_por = null where id = p_entrega;
  else update public.entregas set nota_nova_em = clock_timestamp(), nota_nova_por = eu where id = p_entrega; end if;
end $$;
revoke all on function public.entrega_nota_cancelada(bigint, boolean) from public, anon;
grant execute on function public.entrega_nota_cancelada(bigint, boolean) to authenticated;

-- Trava da saída. A chave leva a hora: se a nota for cancelada de novo, uma liberação antiga não vale
do $m$
declare antes text := pg_get_functiondef('privado.carga_travas(bigint)'::regprocedure); depois text; alvo text := $a$union all select 2, 'pix:' || e.id$a$;
begin
  depois := replace(antes, alvo, $a$union all select 1, 'cancelada:' || e.id || ':' || extract(epoch from e.nota_cancelada_em)::bigint, e.cliente || ', ' || e.doc || ': nota cancelada no K2, falta a nota nova' from e where e.nota_cancelada_em is not null and e.nota_nova_em is null
    $a$ || alvo);
  if length(antes) - length(replace(antes, alvo, '')) <> length(alvo) then raise exception 'carga_travas mudou: conferir antes de aplicar'; end if;
  execute depois;
end $m$;
commit;
