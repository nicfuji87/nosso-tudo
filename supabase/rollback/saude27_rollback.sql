-- Rollback da saude27: volta ao estado anterior (o painel do site fica vazio de novo).
REVOKE SELECT (diagnostico) ON public.saude_dispositivos FROM authenticated;
