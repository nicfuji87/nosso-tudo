-- saude27 (preparado em 30/11/2026): o site abria /app/saude vazio ("Conectar relógio").
--
-- saude_dispositivos libera leitura coluna a coluna (saude01) e a coluna diagnostico, criada na saude11, nunca recebeu GRANT.
-- Para usuários logados, a lista de aparelhos e saude_prontidao respondiam 403 (a Edge usa service_role e não era afetada).
-- A RLS continua valendo (só o próprio espaço), segredo_hash continua sem leitura e anon continua sem acesso.
-- Rollback: supabase/rollback/saude27_rollback.sql.
GRANT SELECT (diagnostico) ON public.saude_dispositivos TO authenticated;
