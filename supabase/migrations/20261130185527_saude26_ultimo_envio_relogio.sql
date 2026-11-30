-- saude26 (preparado em 30/11/2026): o aviso "noite incompleta" nunca aparecia.
--
-- saude_relogio_ultimo_envio descartava como "celular" todo aparelho cujo diagnóstico TEM a chave otimizacao_bateria.
-- A Edge (lerDiag) grava essa chave sempre, com null no relógio. Resultado: nenhum relógio encontrado → NULL →
-- saude_prontidao.dados_incompletos sempre falso. Agora só conta como celular quando o valor é true/false
-- (mesma regra de sincronizacao() na Edge).
--
-- Muda só o corpo desta função: mesma assinatura, permissões mantidas, nenhum dado alterado, fórmula da prontidão intacta.
-- Rollback: supabase/rollback/saude26_rollback.sql.
CREATE OR REPLACE FUNCTION public.saude_relogio_ultimo_envio(p_workspace_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT max(d.ultimo_envio_em) FROM saude_dispositivos d
  WHERE d.workspace_id = p_workspace_id AND d.revogado_em IS NULL
    AND NOT (coalesce(d.nome, '') ~* 'celular|phone' OR coalesce(d.modelo, '') ~* 'SM-S|phone'
             OR coalesce(jsonb_typeof(d.diagnostico->'otimizacao_bateria') = 'boolean', false));
$function$;
