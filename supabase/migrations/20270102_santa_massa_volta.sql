-- Nota da Santa Massa que volta (Marcelo, 02/01/2027): quem decide é o responsável de lá, com duas saídas. Aceita a recusa e cancela a nota, ou a mercadoria
-- vai de novo com a mesma nota e ele prorroga o boleto. Cancelar e prorrogar são feitos fora do app; aqui ficam como lembrete em Notas para acertar.
-- A parte que volta da Santa Massa não vai sozinha para Montar carga: espera a decisão. Rodar nos dois bancos antes de publicar o app.js.
do $x$ declare r record; d text; begin
  for r in select * from (values
      ('public.volta_lista()', $a$e.volta_destino in ('devolver', 'cancelar') and$a$, $a$(e.volta_destino in ('devolver', 'cancelar') or e.volta_destino = 'reentregar' and e.empresa_id = 2) and$a$),
      ('public.volta_acertar(bigint)', $a$and volta_destino in ('devolver', 'cancelar') and$a$, $a$and (volta_destino in ('devolver', 'cancelar') or volta_destino = 'reentregar' and empresa_id = 2) and$a$),
      ('public.volta_conferir(bigint, jsonb)', $a$if e.status = 'parcial' and$a$, $a$if e.empresa_id is distinct from 2 and e.status = 'parcial' and$a$)) as t(f, de, para) loop
    d := pg_get_functiondef(r.f::regprocedure);
    if position(r.para in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, r.de, ''))) <> length(r.de) then raise exception '% diferente do esperado', r.f; end if;
    execute replace(d, r.de, r.para);
  end loop; end $x$;
