-- Rollback da saude26: devolve saude_relogio_ultimo_envio exatamente à versão da saude21 (conferido por md5).
CREATE OR REPLACE FUNCTION public.saude_relogio_ultimo_envio(p_workspace_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT max(d.ultimo_envio_em) FROM saude_dispositivos d
  WHERE d.workspace_id = p_workspace_id AND d.revogado_em IS NULL
    AND NOT (coalesce(d.nome, '') ~* 'celular|phone' OR coalesce(d.modelo, '') ~* 'SM-S|phone'
             OR coalesce(d.diagnostico, '{}'::jsonb) ? 'otimizacao_bateria');
$function$;
