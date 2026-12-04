/**
 * saude28: doença com data de fim afasta da referência o período inteiro. PGlite, dados sintéticos.
 *   deno test -A supabase/tests/saude28_test.ts
 * Usa a prontidão real da saude28 sobre as tabelas de exemplo da saude25 (o radar é substituído por exemplo).
 */
import { PGlite } from "npm:@electric-sql/pglite@0.3.14";
import { assertEquals } from "jsr:@std/assert@1.0.13";

const raiz = new URL("../", import.meta.url);
const ler = (p: string) => Deno.readTextFileSync(new URL(p, raiz)).replaceAll("\r\n", "\n");
const MIG25 = ler("migrations/20261130184628_saude25_lote1.sql");
const MIG28 = ler("migrations/20261204231508_saude28_doenca_periodo.sql");
const WS = "00000000-0000-0000-0000-000000000001";

const BASE = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE TABLE workspaces (id uuid primary key); INSERT INTO workspaces VALUES ('${WS}');
CREATE FUNCTION user_workspaces() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE TABLE saude_eventos (workspace_id uuid, tipo text, inicio timestamptz, fim timestamptz, descartado boolean default false);
CREATE TABLE saude_bpm_minuto (workspace_id uuid, minuto timestamptz);
CREATE TABLE saude_vfc_janelas (workspace_id uuid, inicio timestamptz, cobertura real, rmssd_ms real);
CREATE TABLE saude_samsung (dispositivo_id uuid, workspace_id uuid, uid text, tipo text, inicio timestamptz, dados jsonb, atualizado_em timestamptz);
CREATE FUNCTION saude_radar(uuid, text) RETURNS TABLE (noite date, fc real, fc_normal real, vfc real, vfc_normal real, base int, nivel text)
  LANGUAGE sql STABLE AS $$ SELECT '2026-12-10'::date, 62::real, 63::real, 34::real, 33::real, 25, 'normal' $$;
CREATE TABLE fx_sono (uid text, noite date, inicio timestamptz, fim timestamptz, duracao_min int, dormido_min int, estado text, qualidade text, motivo text);
CREATE FUNCTION saude_sono(uuid, int, text) RETURNS SETOF fx_sono LANGUAGE sql STABLE AS $$ SELECT * FROM fx_sono $$;
-- 30 noites anteriores, todas com FC e VFC
CREATE FUNCTION saude_noites(uuid, int, text) RETURNS TABLE (noite date, fc_repouso real, vfc_noturna real, temp_pele real, sono_inicio timestamptz)
  LANGUAGE sql STABLE AS $$ SELECT '2026-12-10'::date - k, 62::real, 33::real, NULL::real, NULL::timestamptz FROM generate_series(1, 30) k $$;
CREATE FUNCTION saude_resumo_intervalos(uuid, timestamptz[], timestamptz[]) RETURNS TABLE (idx int, carga int) LANGUAGE sql STABLE AS $$ SELECT 1, 0 WHERE false $$;
CREATE FUNCTION saude_relogio_ultimo_envio(uuid) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT NULL::timestamptz $$;
CREATE TABLE fx_agora (t timestamptz); INSERT INTO fx_agora VALUES ('2026-12-10 14:00-03');
CREATE FUNCTION agora_teste() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT t FROM fx_agora $$;
`;
const prontidaoDe = (mig: string) => mig.slice(mig.indexOf("CREATE OR REPLACE FUNCTION public.saude_prontidao(")).replaceAll("now()", "agora_teste()");

async function banco(mig: string) {
  const db = new PGlite();
  await db.exec(BASE);
  await db.exec(MIG25.slice(0, MIG25.indexOf("CREATE OR REPLACE FUNCTION public.saude_prontidao(")));
  await db.exec(prontidaoDe(mig));
  return db;
}
async function base(db: PGlite, doencas: [string, string | null][]) {
  await db.exec("TRUNCATE saude_eventos");
  for (const [i, f] of doencas) await db.query(`INSERT INTO saude_eventos (workspace_id, tipo, inicio, fim) VALUES ($1, 'doenca', $2, $3)`, [WS, i, f]);
  const r = await db.query<{ e: { base_fc: number; base_vfc: number } }>(`SELECT saude_prontidao('${WS}', 'America/Sao_Paulo')->'entradas' e`);
  return [r.rows[0].e.base_fc, r.rows[0].e.base_vfc];
}

Deno.test("sem data de fim, igual à versão anterior (±2 dias do início)", async () => {
  const velho = await banco(MIG25), novo = await banco(MIG28);
  for (const d of [[], [["2026-12-05 12:00-03", null]], [["2026-11-20 12:00-03", null], ["2026-12-08 09:00-03", null]]] as [string, string | null][][]) {
    assertEquals(await base(novo, d), await base(velho, d), JSON.stringify(d));
  }
  assertEquals(await base(novo, [["2026-12-05 12:00-03", null]]), [25, 25]); // 30 noites menos 03–07/12 (5)
});

Deno.test("com data de fim, sai o período inteiro, de 2 dias antes a 2 dias depois", async () => {
  const db = await banco(MIG28);
  // gripe de 27/11 a 04/12: saem as noites 25/11 a 06/12 (12), e a busca vai mais para trás para completar 28
  const [fc, vfc] = await base(db, [["2026-11-27 12:00-03", "2026-12-04 19:50-03"]]);
  assertEquals([fc, vfc], [18, 18]); // das 30 noites (10/11 a 09/12), saem 12
  // doença descartada não conta
  await db.exec("UPDATE saude_eventos SET descartado = true");
  const r = await db.query<{ e: { base_fc: number } }>(`SELECT saude_prontidao('${WS}', 'America/Sao_Paulo')->'entradas' e`);
  assertEquals(r.rows[0].e.base_fc, 28);
});
