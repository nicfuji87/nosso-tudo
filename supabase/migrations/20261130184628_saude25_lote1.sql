-- saude25 (lote 1, preparado em 30/11/2026): achados de triagem, sono inconsistente e prontidão com 3 sinais.
--
-- ADITIVA: cria uma tabela e uma função, e recria saude_prontidao (mesma fórmula prontidao-v2, muda só quando a nota aparece).
-- Nenhum registro existente é alterado. Rollback: supabase/rollback/saude25_rollback.sql.
--
--   * saude_acompanhamentos (só inclusão): o que a PESSOA informou sobre um achado (apneia, ritmo irregular) ou sobre uma
--     noite de sono inconsistente. Fica fora de saude_samsung: a sincronização não a toca, e ela não muda o resultado original.
--     Nenhum estado significa que a condição foi descartada, confirmada ou tratada.
--   * saude_achados: resultados positivos de triagem do Samsung Health Monitor + o último estado informado.
--   * saude_prontidao: nota só com os 3 sinais do dia e ≥ 7 noites de referência de FC e de VFC; campo "avaliacao"
--     (insuficiente | parcial | calibracao | experimental_provisoria | experimental). Os limites 7/21 controlam a
--     apresentação; não validam a fórmula.

CREATE TABLE IF NOT EXISTS saude_acompanhamentos (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id  UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  profile_id    UUID,
  alvo          TEXT NOT NULL CHECK (alvo IN ('achado', 'sono')),
  alvo_id       TEXT NOT NULL CHECK (char_length(alvo_id) BETWEEN 1 AND 120),
  resposta      TEXT NOT NULL,
  nota          TEXT CHECK (char_length(nota) <= 500),
  informado_em  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((alvo = 'achado' AND resposta IN ('pendente', 'em_acompanhamento', 'avaliado'))
      OR (alvo = 'sono' AND resposta IN ('dormi_normal', 'dormi_mal', 'nao_sei')))
);
COMMENT ON TABLE saude_acompanhamentos IS 'Só inclusão. O que a pessoa informou; não altera nem interpreta o dado original. "avaliado" = a pessoa informou que conversou com um médico, não que o médico concluiu algo.';
CREATE INDEX IF NOT EXISTS saude_acompanhamentos_alvo ON saude_acompanhamentos (workspace_id, alvo, alvo_id, id DESC);
ALTER TABLE saude_acompanhamentos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_ws_select ON saude_acompanhamentos;
CREATE POLICY p_ws_select ON saude_acompanhamentos FOR SELECT USING (workspace_id IN (SELECT user_workspaces()));
-- escrita só pela Edge Function (service_role): sem política de INSERT/UPDATE/DELETE para usuários
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON saude_acompanhamentos FROM anon, authenticated;

CREATE OR REPLACE FUNCTION saude_achados(p_workspace_id uuid)
RETURNS TABLE (uid text, tipo text, sinal text, registrado_em timestamptz, fonte text, estado text, informado_em timestamptz, nota text)
LANGUAGE sql STABLE SET search_path TO 'public'
AS $$
  -- todos os positivos: um resultado posterior negativo não apaga o anterior; o mesmo registro vindo de 2 aparelhos conta 1 vez
  WITH a AS (
    SELECT DISTINCT ON (s.uid) s.uid, s.tipo, coalesce(s.dados->>'sinal', s.dados->>'status') AS sinal, s.inicio
    FROM saude_samsung s
    WHERE s.workspace_id = p_workspace_id AND s.tipo IN ('apneia', 'ritmo_irregular')
      AND coalesce(s.dados->>'sinal', s.dados->>'status') = 'DETECTED'
    ORDER BY s.uid, s.atualizado_em DESC
  )
  SELECT a.uid, a.tipo, a.sinal, a.inicio, 'Samsung Health Monitor', coalesce(u.resposta, 'pendente'), u.informado_em, u.nota
  FROM a
  LEFT JOIN LATERAL (
    SELECT c.resposta, c.informado_em, c.nota FROM saude_acompanhamentos c
    WHERE c.workspace_id = p_workspace_id AND c.alvo = 'achado' AND c.alvo_id = a.uid
    ORDER BY c.id DESC LIMIT 1
  ) u ON true
  ORDER BY a.inicio DESC;
$$;
REVOKE EXECUTE ON FUNCTION saude_achados(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION saude_achados(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.saude_prontidao(p_workspace_id uuid, p_tz text DEFAULT 'America/Sao_Paulo'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  hoje DATE := (now() AT TIME ZONE p_tz)::date;
  r RECORD;
  sn RECORD;
  nt RECORD;
  tem_radar BOOLEAN := false;
  tem_sono BOOLEAN := false;
  fatores JSONB := '[]'::jsonb;
  faltando JSONB := '[]'::jsonb;
  score NUMERIC := 100;
  sinais INT := 0;
  tem_fisio BOOLEAN := false;
  efeito NUMERIC;
  horas NUMERIC;
  sono_estado TEXT;
  sono_motivo TEXT;
  sono_uid TEXT;
  aguda INT := 0;
  cronica NUMERIC;
  razao NUMERIC;
  desde_dados TIMESTAMPTZ;
  inis TIMESTAMPTZ[];
  fins TIMESTAMPTZ[];
  acordar INT;
  deitar INT;
  regular NUMERIC;
  qtd_noites INT;
  nivel TEXT;
  confianca TEXT;
  base_noites INT := 0;
  meta NUMERIC := 7.0;
  v_fc NUMERIC; v_fcn NUMERIC; v_vfc NUMERIC; v_vfcn NUMERIC;
  -- saude21
  noite_ini TIMESTAMPTZ;
  noite_fim TIMESTAMPTZ;
  envio_relogio TIMESTAMPTZ;
  incompleta BOOLEAN := false;
  jan_total INT := 0;
  jan_boas INT := 0;
  jan_cob NUMERIC;
  -- saude23
  estado_nota TEXT := 'final';
  suficiente BOOLEAN := false;  -- saude24
  -- saude25
  n_fc INT := 0; n_vfc INT := 0; base_ref INT := 0;
  validos INT := 0;
  avaliacao TEXT;
BEGIN
  SELECT * INTO r FROM saude_radar(p_workspace_id, p_tz) x WHERE x.noite = hoje LIMIT 1;
  IF FOUND THEN
    tem_radar := true; base_noites := r.base;
    v_fc := r.fc; v_fcn := r.fc_normal; v_vfc := r.vfc; v_vfcn := r.vfc_normal;
  END IF;

  -- saude25: noites válidas de referência POR INDICADOR (a mesma seleção do radar: até 28 noites, sem as de doença).
  -- O sono não tem referência pessoal na fórmula: compara com a meta fixa.
  SELECT count(q.fc_repouso)::int, count(q.vfc_noturna)::int INTO n_fc, n_vfc
  FROM (
    SELECT x.fc_repouso, x.vfc_noturna
    FROM saude_noites(p_workspace_id, 75, p_tz) x
    WHERE x.noite < hoje
      AND (x.fc_repouso IS NOT NULL OR x.vfc_noturna IS NOT NULL OR x.temp_pele IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM saude_eventos e
                      WHERE e.workspace_id = p_workspace_id AND e.tipo = 'doenca' AND NOT e.descartado
                        AND (e.inicio AT TIME ZONE p_tz)::date BETWEEN x.noite - 2 AND x.noite + 2)
    ORDER BY x.noite DESC LIMIT 28
  ) q;
  base_ref := least(n_fc, n_vfc);

  -- repouso e VFC: só comparam com o normal a partir de 3 noites
  IF tem_radar AND v_fc IS NOT NULL AND v_fcn IS NOT NULL AND base_noites >= 3 THEN
    tem_fisio := true; sinais := sinais + 1;
    efeito := -least(25, greatest(0, round((v_fc - v_fcn) * 5)));
    score := score + efeito;
    fatores := fatores || jsonb_build_object('sinal', 'repouso', 'efeito', efeito, 'valor', round(v_fc), 'normal', round(v_fcn),
      'texto', format('Repouso %s bpm (normal %s)', round(v_fc), round(v_fcn)));
  ELSE
    faltando := faltando || to_jsonb('repouso'::text);
  END IF;
  IF tem_radar AND v_vfc IS NOT NULL AND v_vfcn IS NOT NULL AND v_vfcn > 0 AND base_noites >= 3 THEN
    tem_fisio := true; sinais := sinais + 1;
    efeito := -least(25, greatest(0, round((1 - v_vfc / v_vfcn) * 100)));
    score := score + efeito;
    fatores := fatores || jsonb_build_object('sinal', 'vfc', 'efeito', efeito, 'valor', round(v_vfc), 'normal', round(v_vfcn),
      'texto', format('VFC %s ms (normal %s)', round(v_vfc), round(v_vfcn)));
  ELSE
    faltando := faltando || to_jsonb('vfc'::text);
  END IF;
  IF tem_radar AND r.nivel IN ('observar', 'estresse') THEN
    efeito := CASE r.nivel WHEN 'estresse' THEN -20 ELSE -5 END;
    score := score + efeito;
    fatores := fatores || jsonb_build_object('sinal', 'radar', 'efeito', efeito,
      'texto', CASE r.nivel WHEN 'estresse' THEN 'Radar: vários sinais fora do seu normal' ELSE 'Radar: um sinal fora do seu normal' END);
  END IF;

  -- sono: sessão canônica do Samsung Health da noite de hoje
  SELECT * INTO sn FROM saude_sono(p_workspace_id, 2, p_tz) x WHERE x.noite = hoje LIMIT 1;
  IF FOUND THEN
    tem_sono := true;
    sono_uid := sn.uid;
    noite_ini := sn.inicio; noite_fim := sn.fim;
    horas := round(sn.dormido_min / 60.0, 2);
    sono_estado := sn.estado;
    IF sn.estado = 'parcial' THEN
      sono_motivo := 'sessão ainda sendo atualizada pelo Samsung Health';
      faltando := faltando || to_jsonb('sono'::text);
    ELSIF sn.qualidade = 'suspeito' THEN
      sono_estado := 'contraditorio'; sono_motivo := sn.motivo;
      faltando := faltando || to_jsonb('sono'::text);
      fatores := fatores || jsonb_build_object('sinal', 'sono', 'efeito', 0, 'aviso', true,
        'texto', 'Sono com registro contraditório — fora da nota');
    ELSE
      sinais := sinais + 1;
      efeito := -least(25, greatest(0, round((meta - horas) * 10)));
      score := score + efeito;
      fatores := fatores || jsonb_build_object('sinal', 'sono', 'efeito', efeito, 'valor', horas,
        'texto', format('%s h %s min dormidos', floor(horas), lpad(round((horas - floor(horas)) * 60)::text, 2, '0')));
    END IF;
  END IF;
  IF NOT tem_sono THEN
    SELECT * INTO nt FROM saude_noites(p_workspace_id, 2, p_tz) x WHERE x.noite = hoje AND x.sono_inicio IS NOT NULL LIMIT 1;
    sono_estado := CASE WHEN FOUND THEN 'aguardando' ELSE 'ausente' END;
    sono_motivo := CASE WHEN FOUND THEN 'aguardando o sono do Samsung Health (a estimativa do relógio não entra na nota)'
                        ELSE 'sem sono registrado nesta noite' END;
    faltando := faltando || to_jsonb('sono'::text);
  END IF;

  -- saude21: janela da noite (sono do Samsung ou 22h–6h) e último envio do relógio
  noite_ini := coalesce(noite_ini, ((hoje - 1) + time '22:00') AT TIME ZONE p_tz);
  noite_fim := coalesce(noite_fim, (hoje + time '06:00') AT TIME ZONE p_tz);
  envio_relogio := saude_relogio_ultimo_envio(p_workspace_id);
  IF envio_relogio IS NOT NULL AND envio_relogio < noite_fim AND noite_fim <= now() THEN
    incompleta := true;
    fatores := fatores || jsonb_build_object('sinal', 'dados', 'efeito', 0, 'aviso', true,
      'texto', format('Noite incompleta: o relógio não envia desde %s — a nota pode mudar quando ele sincronizar',
                      to_char(envio_relogio AT TIME ZONE p_tz, 'HH24:MI')));
  END IF;

  -- saude21: por que a VFC ficou fora (sinal batimento a batimento fraco)
  SELECT count(*), count(*) FILTER (WHERE j.cobertura >= 0.8), avg(j.cobertura)
  INTO jan_total, jan_boas, jan_cob
  FROM saude_vfc_janelas j
  WHERE j.workspace_id = p_workspace_id AND j.inicio >= noite_ini AND j.inicio < noite_fim;
  IF v_vfc IS NULL THEN
    IF jan_total >= 6 AND jan_boas < 6 THEN
      fatores := fatores || jsonb_build_object('sinal', 'vfc', 'efeito', 0, 'aviso', true, 'valor', round(jan_cob * 100),
        'texto', format('VFC fora da nota: intervalos entre batimentos insuficientes (%s de %s janelas com 80%% ou mais; causa não identificada)',
                        jan_boas, jan_total));
    END IF;
  END IF;

  -- saude23: a nota é provisória enquanto a noite está em andamento, o relógio não mandou o fim da noite
  -- ou o sono do Samsung Health ainda não chegou (28/11: 54 às 02:23, 83 "alto" às 06:30, 72 às 07:52 com o sono)
  -- saude25: nota só com os 3 sinais do dia e pelo menos 7 noites de referência da FC e da VFC
  validos := (v_fc IS NOT NULL)::int + (v_vfc IS NOT NULL)::int
           + (tem_sono AND sono_estado NOT IN ('parcial', 'contraditorio'))::int;
  suficiente := tem_fisio AND sinais >= 3 AND base_ref >= 7;
  avaliacao := CASE WHEN validos <= 1 THEN 'insuficiente' WHEN validos = 2 THEN 'parcial'
                    WHEN NOT suficiente THEN 'calibracao'
                    WHEN base_ref < 21 THEN 'experimental_provisoria' ELSE 'experimental' END;
  BEGIN
    IF now() < noite_fim THEN
      estado_nota := 'noite_em_andamento';
    ELSIF incompleta THEN
      estado_nota := 'noite_incompleta';
    ELSIF sono_estado IN ('aguardando', 'parcial')
       OR (sono_estado = 'ausente' AND (now() AT TIME ZONE p_tz)::time < time '12:00') THEN
      estado_nota := 'aguardando_sono';
    ELSIF NOT suficiente THEN
      estado_nota := CASE WHEN validos = 0 THEN 'sem_dados' WHEN validos = 1 THEN 'sinais_insuficientes'
                          WHEN validos = 2 THEN 'avaliacao_parcial' ELSE 'em_calibracao' END;
    END IF;
    IF NOT suficiente THEN
      fatores := fatores || jsonb_build_object('sinal', 'insuficiente', 'efeito', 0, 'aviso', true,
        'texto', CASE avaliacao
          WHEN 'calibracao' THEN format('Em calibração: referência de %s noites de FC e %s de VFC (mínimo 7 de cada)', n_fc, n_vfc)
          WHEN 'parcial' THEN 'Avaliação parcial: 2 de 3 sinais válidos, sem nota'
          ELSE format('Dados insuficientes: %s de 3 sinais válidos, sem nota', validos) END);
    ELSIF estado_nota = 'noite_em_andamento' THEN
      fatores := fatores || jsonb_build_object('sinal', 'provisoria', 'efeito', 0, 'aviso', true,
        'texto', 'Nota provisória: a noite ainda está em andamento — sai completa depois que você acordar');
    ELSIF estado_nota = 'aguardando_sono' THEN
      fatores := fatores || jsonb_build_object('sinal', 'provisoria', 'efeito', 0, 'aviso', true,
        'texto', 'Nota provisória: ainda sem o sono do Samsung Health — pode cair quando ele chegar');
    END IF;
  END;

  -- carga: 7 dias × média semanal dos 28 dias (só com ≥ 21 dias de dados)
  SELECT array_agg(e.inicio), array_agg(coalesce(e.fim, e.inicio)) INTO inis, fins
  FROM saude_eventos e
  WHERE e.workspace_id = p_workspace_id AND e.tipo = 'treino' AND NOT e.descartado AND e.inicio >= now() - interval '28 days';
  IF inis IS NOT NULL THEN
    SELECT coalesce(sum(x.carga) FILTER (WHERE inis[x.idx] >= now() - interval '7 days'), 0), sum(x.carga)
    INTO aguda, cronica FROM saude_resumo_intervalos(p_workspace_id, inis, fins) x;
  END IF;
  SELECT min(minuto) INTO desde_dados FROM saude_bpm_minuto WHERE workspace_id = p_workspace_id AND minuto >= now() - interval '60 days';
  IF desde_dados IS NOT NULL AND desde_dados <= now() - interval '21 days' AND coalesce(cronica, 0) > 0 THEN
    cronica := cronica / 4.0;
    razao := round(aguda / cronica, 2);
    IF razao > 1.3 THEN
      efeito := CASE WHEN razao > 1.5 THEN -15 ELSE -8 END;
      score := score + efeito;
      fatores := fatores || jsonb_build_object('sinal', 'carga', 'efeito', efeito,
        'texto', format('Carga da semana %s× o seu habitual', replace(razao::text, '.', ',')));
    END IF;
  ELSE
    cronica := NULL;
  END IF;

  -- horário: acordar típico (mediana de 21 noites do Samsung Health) − 7h30 − 15 min
  WITH x AS (
    SELECT extract(epoch FROM (s.fim AT TIME ZONE p_tz)::time)::int / 60 AS fim_min,
           (extract(epoch FROM (s.inicio AT TIME ZONE p_tz)::time)::int / 60 + 720) % 1440 AS ini_min_12
    FROM saude_sono(p_workspace_id, 21, p_tz) s WHERE s.estado = 'finalizado'
  )
  SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY fim_min)::int, stddev_samp(ini_min_12), count(*)
  INTO acordar, regular, qtd_noites FROM x;
  IF qtd_noites >= 3 THEN deitar := ((acordar - 465) % 1440 + 1440) % 1440; ELSE acordar := NULL; END IF;

  score := greatest(0, least(100, score));
  confianca := CASE WHEN NOT suficiente THEN NULL
                    WHEN sinais >= 3 AND base_ref >= 21 THEN 'alta'
                    WHEN sinais >= 2 THEN 'media' ELSE 'baixa' END;
  nivel := CASE WHEN NOT suficiente THEN NULL WHEN score >= 80 THEN 'alto' WHEN score >= 60 THEN 'moderado' ELSE 'baixo' END;
  RETURN jsonb_build_object(
    'algoritmo', 'prontidao-v2',
    'dia', hoje,
    'score', CASE WHEN suficiente THEN round(score) END,
    'nivel', nivel,
    'confianca', confianca,
    'calibrando', base_ref < 7, 'referencia_provisoria', base_ref < 21,
    'avaliacao', avaliacao,
    'confianca_motivo', format('%s de 3 sinais válidos (repouso, VFC, sono) · referência: %s noites de FC e %s de VFC%s%s', validos, n_fc, n_vfc,
      CASE WHEN base_ref < 7 THEN ' (mínimo 7)' WHEN base_ref < 21 THEN ' (provisória até 21)' ELSE '' END,
      CASE WHEN NOT suficiente THEN ' · sem nota' ELSE CASE estado_nota WHEN 'noite_em_andamento' THEN ' · nota provisória (noite em andamento)'
                       WHEN 'noite_incompleta' THEN ' · nota provisória (noite ainda incompleta)'
                       WHEN 'aguardando_sono' THEN ' · nota provisória (sem o sono ainda)' ELSE '' END END),
    'base_noites', base_noites,
    'fatores', fatores,
    'faltando', faltando,
    'dados_incompletos', incompleta,
    'relogio_ultimo_envio', envio_relogio,
    'estado_nota', estado_nota,
    'nota_provisoria', suficiente AND estado_nota IN ('noite_em_andamento', 'noite_incompleta', 'aguardando_sono'),
    'entradas', jsonb_build_object(
      'fc', round(v_fc, 1), 'fc_normal', round(v_fcn, 1), 'vfc', round(v_vfc, 1), 'vfc_normal', round(v_vfcn, 1),
      'sono_h', horas, 'sono_estado', sono_estado, 'sono_uid', sono_uid, 'base_noites', base_noites,
      'carga_aguda', aguda, 'carga_razao', razao, 'dados_incompletos', incompleta, 'estado_nota', estado_nota, 'avaliacao', avaliacao,
      -- 'sinais' só acompanha a nota: o celular 1.0.2 escreve "mínimo 2" quando recebe esse número sem nota
      'sinais', CASE WHEN suficiente THEN sinais END, 'sinais_validos', validos, 'base_fc', n_fc, 'base_vfc', n_vfc,
      'vfc_janelas', jan_total, 'vfc_janelas_boas', jan_boas),
    -- dois registros técnicos independentes: um não implica o outro
    'qualidade', jsonb_build_object(
      'sono', jsonb_build_object('noite', hoje, 'uid', sono_uid, 'estado', sono_estado, 'motivo', sono_motivo, 'horas_brutas', horas),
      'vfc', jsonb_build_object('noite', hoje, 'disponivel', v_vfc IS NOT NULL, 'janelas', jan_total, 'janelas_boas', jan_boas)),
    'carga', jsonb_build_object('aguda', aguda, 'cronica_semana', round(cronica), 'razao', razao),
    'sono', jsonb_build_object(
      -- sono contraditório não é duração confiável: o valor importado fica só em horas_brutas (auditoria)
      'horas', CASE WHEN sono_estado = 'contraditorio' THEN NULL ELSE horas END, 'horas_brutas', horas, 'estado', sono_estado, 'motivo', sono_motivo, 'meta', meta,
      'acordar', CASE WHEN acordar IS NOT NULL THEN lpad((acordar / 60)::text, 2, '0') || ':' || lpad((acordar % 60)::text, 2, '0') END,
      'deitar', CASE WHEN acordar IS NOT NULL THEN lpad((deitar / 60)::text, 2, '0') || ':' || lpad((deitar % 60)::text, 2, '0') END,
      'regularidade_min', CASE WHEN qtd_noites >= 3 THEN round(regular) END,
      'noites', coalesce(qtd_noites, 0))
  );
END;
$function$;
