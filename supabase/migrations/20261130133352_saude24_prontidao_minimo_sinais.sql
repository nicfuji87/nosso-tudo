-- saude24 (30/11/2026): prontidão exige 2 sinais; histórico guarda a mudança de estado.
--
-- 30/11 a nota saiu 100 "alto" só com a FC de repouso: a conta parte de 100 e só desconta o que foi medido, então
-- quanto menos dado, maior a nota. Agora, com menos de 2 dos 3 sinais (repouso, VFC, sono), não há nota nem nível.
--   * estado_nota ganha sinais_insuficientes e sem_dados (antes uma nota vazia aparecia como "final").
--   * nota_provisoria só quando existe nota.
--   * o aviso da VFC descreve o que foi medido, sem afirmar a causa: as noites ruins (22, 27 e 30/11) são as mesmas em
--     que o Samsung Health marcou 47–80% acordado, e a causa é desconhecida.
--   * histórico: com a mesma nota, a passagem provisória → final não era gravada (30/11 parou às 02:49).
-- Altera a função da saude23 por substituição; cada trecho precisa existir exatamente uma vez, senão a migração falha.
DO $mig$
DECLARE
  d text := pg_get_functiondef('public.saude_prontidao(uuid,text)'::regprocedure);
  t text[] := ARRAY[
    $a$  estado_nota TEXT := 'final';$a$,
    $b$  estado_nota TEXT := 'final';
  suficiente BOOLEAN := false;  -- saude24$b$,

    $a$  IF tem_fisio THEN
    IF now() < noite_fim THEN$a$,
    $b$  -- saude24: sem pelo menos 2 sinais não há nota
  suficiente := tem_fisio AND sinais >= 2;
  BEGIN
    IF now() < noite_fim THEN$b$,

    $a$      estado_nota := 'aguardando_sono';
    END IF;
    IF estado_nota = 'noite_em_andamento' THEN$a$,
    $b$      estado_nota := 'aguardando_sono';
    ELSIF NOT suficiente THEN
      estado_nota := CASE WHEN sinais = 0 THEN 'sem_dados' ELSE 'sinais_insuficientes' END;
    END IF;
    IF NOT suficiente THEN
      fatores := fatores || jsonb_build_object('sinal', 'insuficiente', 'efeito', 0, 'aviso', true,
        'texto', format('Sem nota: %s de 3 sinais medidos (mínimo 2)', sinais));
    ELSIF estado_nota = 'noite_em_andamento' THEN$b$,

    $a$ainda sem o sono do Samsung Health — pode cair quando ele chegar');
    END IF;
  END IF;$a$,
    $b$ainda sem o sono do Samsung Health — pode cair quando ele chegar');
    END IF;
  END;$b$,

    $a$        'texto', format('VFC fora da nota: sinal batimento a batimento fraco (%s%% da noite; mínimo 80%%) — confira o ajuste da pulseira',
                        round(jan_cob * 100)));$a$,
    $b$        'texto', format('VFC fora da nota: intervalos entre batimentos insuficientes (%s de %s janelas com 80%% ou mais; causa não identificada)',
                        jan_boas, jan_total));$b$,

    $a$CASE WHEN NOT tem_fisio THEN NULL
                    WHEN sinais >= 3$a$,
    $b$CASE WHEN NOT suficiente THEN NULL
                    WHEN sinais >= 3$b$,

    $a$CASE WHEN NOT tem_fisio THEN NULL WHEN score >= 80$a$,
    $b$CASE WHEN NOT suficiente THEN NULL WHEN score >= 80$b$,

    $a$'score', CASE WHEN tem_fisio THEN round(score) END$a$,
    $b$'score', CASE WHEN suficiente THEN round(score) END$b$,

    $a$      CASE estado_nota WHEN 'noite_em_andamento' THEN ' · nota$a$,
    $b$      CASE WHEN NOT suficiente THEN ' · sem nota (mínimo 2 sinais)' ELSE CASE estado_nota WHEN 'noite_em_andamento' THEN ' · nota$b$,

    $a$' · nota provisória (sem o sono ainda)' ELSE '' END),$a$,
    $b$' · nota provisória (sem o sono ainda)' ELSE '' END END),$b$,

    $a$'nota_provisoria', estado_nota <> 'final',$a$,
    $b$'nota_provisoria', suficiente AND estado_nota IN ('noite_em_andamento', 'noite_incompleta', 'aguardando_sono'),$b$,

    $a$'estado_nota', estado_nota,
      'vfc_janelas'$a$,
    $b$'estado_nota', estado_nota, 'sinais', sinais,
      'vfc_janelas'$b$
  ];
  i int;
BEGIN
  FOR i IN 1 .. array_length(t, 1) / 2 LOOP
    IF (length(d) - length(replace(d, t[2*i-1], ''))) / length(t[2*i-1]) <> 1 THEN
      RAISE EXCEPTION 'saude24: trecho % não encontrado exatamente uma vez', i;
    END IF;
    d := replace(d, t[2*i-1], t[2*i]);
  END LOOP;
  EXECUTE d;
END
$mig$;

-- ------------------------------------------------------------------ histórico: estado também conta como mudança
CREATE OR REPLACE FUNCTION saude_prontidao_hist_sem_duplicata()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  u RECORD;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('saude_prontidao_hist:' || NEW.workspace_id::text || ':' || NEW.dia::text, 0));
  SELECT h.score, h.confianca, h.algoritmo, h.entradas->>'estado_nota' AS estado INTO u
  FROM saude_prontidao_hist h
  WHERE h.workspace_id = NEW.workspace_id AND h.dia = NEW.dia
  ORDER BY h.calculado_em DESC
  LIMIT 1;
  IF FOUND AND u.score IS NOT DISTINCT FROM NEW.score AND u.confianca IS NOT DISTINCT FROM NEW.confianca
     AND u.algoritmo IS NOT DISTINCT FROM NEW.algoritmo
     AND u.estado IS NOT DISTINCT FROM (NEW.entradas->>'estado_nota') THEN
    RETURN NULL; -- igual à última: não grava
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION saude_prontidao_hist_sem_duplicata() FROM PUBLIC, anon, authenticated;
