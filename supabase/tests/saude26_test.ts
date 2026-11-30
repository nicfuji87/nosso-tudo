/**
 * Testes da saude26 (último envio do relógio) num Postgres embarcado (PGlite), com dados sintéticos. Não toca em produção.
 *   deno test -A supabase/tests/saude26_test.ts
 * saude_relogio_ultimo_envio e saude_prontidao são as reais; radar, sono e noites vêm de tabelas de exemplo.
 */
import { PGlite } from "npm:@electric-sql/pglite@0.3.14";
import { assert, assertEquals } from "jsr:@std/assert@1.0.13";

const raiz = new URL("../", import.meta.url);
const ler = (p: string) => Deno.readTextFileSync(new URL(p, raiz)).replaceAll("\r\n", "\n");
const MIG25 = ler("migrations/20261130184628_saude25_lote1.sql");
const MIG26 = ler("migrations/20261130185527_saude26_ultimo_envio_relogio.sql");
const ROLLBACK = ler("rollback/saude26_rollback.sql");
/** md5 de pg_get_functiondef(saude_relogio_ultimo_envio) em produção, lido em 30/11/2026 (saude21). */
const MD5_PRODUCAO = "27a5864481640f9d0130e5790b6262bc";
const WS = "00000000-0000-0000-0000-000000000001";
const OUTRO = "00000000-0000-0000-0000-000000000002";

const BASE = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE TABLE workspaces (id uuid primary key);
INSERT INTO workspaces VALUES ('${WS}'), ('${OUTRO}');
CREATE FUNCTION user_workspaces() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE TABLE saude_dispositivos (workspace_id uuid, nome text, modelo text, diagnostico jsonb, ultimo_envio_em timestamptz, revogado_em timestamptz);
CREATE TABLE saude_eventos (workspace_id uuid, tipo text, inicio timestamptz, fim timestamptz, descartado boolean default false);
CREATE TABLE saude_bpm_minuto (workspace_id uuid, minuto timestamptz);
CREATE TABLE saude_vfc_janelas (workspace_id uuid, inicio timestamptz, cobertura real, rmssd_ms real);
CREATE TABLE saude_samsung (dispositivo_id uuid, workspace_id uuid, uid text, tipo text, inicio timestamptz, dados jsonb, atualizado_em timestamptz);
CREATE FUNCTION saude_radar(uuid, text) RETURNS TABLE (noite date, fc real, fc_normal real, vfc real, vfc_normal real, base int, nivel text)
  LANGUAGE sql STABLE AS $$ SELECT '2026-12-10'::date, 62::real, 63::real, 34::real, 33::real, 25, 'normal' $$;
CREATE TABLE fx_sono (uid text, noite date, inicio timestamptz, fim timestamptz, duracao_min int, dormido_min int, estado text, qualidade text, motivo text);
CREATE FUNCTION saude_sono(uuid, int, text) RETURNS SETOF fx_sono LANGUAGE sql STABLE AS $$ SELECT * FROM fx_sono $$;
CREATE FUNCTION saude_noites(uuid, int, text) RETURNS TABLE (noite date, fc_repouso real, vfc_noturna real, temp_pele real, sono_inicio timestamptz)
  LANGUAGE sql STABLE AS $$ SELECT '2026-12-10'::date - k, 62::real, 33::real, NULL::real, NULL::timestamptz FROM generate_series(1, 25) k $$;
CREATE FUNCTION saude_resumo_intervalos(uuid, timestamptz[], timestamptz[]) RETURNS TABLE (idx int, carga int) LANGUAGE sql STABLE AS $$ SELECT 1, 0 WHERE false $$;
CREATE TABLE fx_agora (t timestamptz);
CREATE FUNCTION agora_teste() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT t FROM fx_agora $$;
`;

/** Banco como está em produção hoje: função antiga (saude21) + saude25, com o relógio controlado pelo teste. */
async function banco() {
  const db = new PGlite();
  await db.exec(BASE);
  await db.exec(ROLLBACK);
  await db.exec(`REVOKE EXECUTE ON FUNCTION saude_relogio_ultimo_envio(uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION saude_relogio_ultimo_envio(uuid) TO authenticated, service_role;`);
  const i = MIG25.indexOf("CREATE OR REPLACE FUNCTION public.saude_prontidao(");
  await db.exec(MIG25.slice(0, i));
  await db.exec(MIG25.slice(i).replaceAll("now()", "agora_teste()"));
  return db;
}
type Disp = { ws?: string; nome: string | null; modelo: string | null; diag: unknown; envio: string | null; revogado?: boolean };
async function aparelhos(db: PGlite, lista: Disp[]) {
  await db.exec("TRUNCATE saude_dispositivos");
  for (const d of lista) {
    await db.query(`INSERT INTO saude_dispositivos VALUES ($1, $2, $3, $4::text::jsonb, $5, $6)`,
      [d.ws ?? WS, d.nome, d.modelo, d.diag === undefined ? null : JSON.stringify(d.diag), d.envio, d.revogado ? "2026-12-01 00:00-03" : null]);
  }
}
async function ultimo(db: PGlite, ws = WS) {
  const r = await db.query<{ t: string | null }>(`SELECT to_char(saude_relogio_ultimo_envio('${ws}') AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') t`);
  return r.rows[0].t;
}
// deno-lint-ignore no-explicit-any
async function prontidao(db: PGlite, agora: string, sono: boolean): Promise<any> {
  await db.exec(`TRUNCATE fx_agora, fx_sono; INSERT INTO fx_agora VALUES ('${agora}')`);
  if (sono) await db.exec(`INSERT INTO fx_sono VALUES ('sono:x', '2026-12-10', '2026-12-09 22:30-03', '2026-12-10 05:36-03', 426, 390, 'finalizado', 'bom', NULL)`);
  return (await db.query<{ r: unknown }>(`SELECT saude_prontidao('${WS}', 'America/Sao_Paulo') r`)).rows[0].r;
}
// como a Edge grava: a chave existe nos dois, com null no relógio e true/false no celular
const RELOGIO = (envio: string): Disp => ({ nome: "Galaxy Watch 6", modelo: "SM-R945F", diag: { versao: "0.9.10", otimizacao_bateria: null }, envio });
const CELULAR = (envio: string): Disp => ({ nome: "Celular (Galaxy S25 Ultra)", modelo: "samsung SM-S938B", diag: { otimizacao_bateria: false }, envio });

Deno.test("reproduz o defeito: a versão atual não encontra o relógio", async () => {
  const db = await banco();
  await aparelhos(db, [RELOGIO("2026-12-10 03:10-03"), CELULAR("2026-12-10 08:50-03")]);
  assertEquals(await ultimo(db), null);
  const p = await prontidao(db, "2026-12-10 09:00-03", true);
  assertEquals([p.dados_incompletos, p.estado_nota], [false, "final"]);
});

Deno.test("acha o relógio e não confunde com o celular", async () => {
  const db = await banco();
  await db.exec(MIG26);
  await aparelhos(db, [RELOGIO("2026-12-10 03:10-03"), CELULAR("2026-12-10 08:50-03")]);
  assertEquals(await ultimo(db), "03:10");
});

Deno.test("formas do diagnóstico: ausente, vazio, só a chave null, true e false", async () => {
  const db = await banco();
  await db.exec(MIG26);
  const casos: [unknown, string | null][] = [
    [undefined, "03:10"], [{}, "03:10"], [null, "03:10"], [{ otimizacao_bateria: null }, "03:10"],
    [{ otimizacao_bateria: true }, null], [{ otimizacao_bateria: false }, null],
  ];
  for (const [diag, esperado] of casos) {
    await aparelhos(db, [{ nome: "Aparelho", modelo: "SM-R945F", diag, envio: "2026-12-10 03:10-03" }]);
    assertEquals(await ultimo(db), esperado, JSON.stringify(diag));
  }
  // celular sem diagnóstico ainda é reconhecido pelo nome ou pelo modelo
  await aparelhos(db, [{ nome: "Celular", modelo: null, diag: undefined, envio: "2026-12-10 03:10-03" }, { nome: null, modelo: "samsung SM-S938B", diag: undefined, envio: "2026-12-10 04:10-03" }]);
  assertEquals(await ultimo(db), null);
});

Deno.test("ignora relógio revogado, de outro espaço ou que nunca enviou; com dois, vale o mais recente", async () => {
  const db = await banco();
  await db.exec(MIG26);
  await aparelhos(db, [{ ...RELOGIO("2026-12-10 08:00-03"), revogado: true }, { ...RELOGIO("2026-12-10 08:30-03"), ws: OUTRO }, RELOGIO("2026-12-10 03:10-03"), RELOGIO("2026-12-10 02:00-03"), { ...RELOGIO(""), envio: null }]);
  assertEquals(await ultimo(db), "03:10");
  assertEquals(await ultimo(db, OUTRO), "08:30");
  await aparelhos(db, [{ ...RELOGIO(""), envio: null }]);
  assertEquals(await ultimo(db), null);
});

Deno.test("prontidão: avisa a noite incompleta e some quando o relógio sincroniza, sem mudar a nota", async () => {
  const db = await banco();
  await aparelhos(db, [RELOGIO("2026-12-10 03:10-03"), CELULAR("2026-12-10 08:50-03")]);
  const antes = await prontidao(db, "2026-12-10 09:00-03", true);
  await db.exec(MIG26);
  const parado = await prontidao(db, "2026-12-10 09:00-03", true);
  assertEquals([parado.dados_incompletos, parado.estado_nota, parado.nota_provisoria], [true, "noite_incompleta", true]);
  assertEquals([parado.score, parado.nivel], [antes.score, antes.nivel], "a fórmula não muda");
  assert(JSON.stringify(parado.fatores).includes("o relógio não envia desde 03:10"));
  // 1 min antes do fim do sono ainda é incompleta; no fim do sono já não é
  await aparelhos(db, [RELOGIO("2026-12-10 05:35-03")]);
  assertEquals((await prontidao(db, "2026-12-10 09:00-03", true)).dados_incompletos, true);
  await aparelhos(db, [RELOGIO("2026-12-10 05:36-03")]);
  const ok = await prontidao(db, "2026-12-10 09:00-03", true);
  assertEquals([ok.dados_incompletos, ok.estado_nota, ok.nota_provisoria, ok.score], [false, "final", false, antes.score]);
});

Deno.test("prontidão: durante a noite continua 'em andamento' e, sem sono importado, a referência é 06:00", async () => {
  const db = await banco();
  await db.exec(MIG26);
  await aparelhos(db, [RELOGIO("2026-12-10 03:10-03")]);
  const noite = await prontidao(db, "2026-12-10 04:00-03", false);
  assertEquals([noite.dados_incompletos, noite.estado_nota], [false, "noite_em_andamento"]);
  assertEquals((await prontidao(db, "2026-12-10 07:00-03", false)).estado_nota, "noite_incompleta");
  await aparelhos(db, [RELOGIO("2026-12-10 06:00-03")]);
  assertEquals((await prontidao(db, "2026-12-10 07:00-03", false)).estado_nota, "aguardando_sono");
});

Deno.test("rollback exato, permissões mantidas e reaplicação segura", async () => {
  const db = await banco();
  const md5 = async () => (await db.query<{ m: string }>(`SELECT md5(pg_get_functiondef('saude_relogio_ultimo_envio(uuid)'::regprocedure)) m`)).rows[0].m;
  const acl = async () => (await db.query(`SELECT has_function_privilege('anon', 'saude_relogio_ultimo_envio(uuid)', 'execute') a,
    has_function_privilege('authenticated', 'saude_relogio_ultimo_envio(uuid)', 'execute') b, has_function_privilege('service_role', 'saude_relogio_ultimo_envio(uuid)', 'execute') c`)).rows[0];
  assertEquals(await md5(), MD5_PRODUCAO);
  await db.exec(MIG26);
  await db.exec(MIG26);
  assertEquals(await acl(), { a: false, b: true, c: true });
  assert(await md5() !== MD5_PRODUCAO);
  await db.exec(ROLLBACK);
  assertEquals(await md5(), MD5_PRODUCAO);
  assertEquals(await acl(), { a: false, b: true, c: true });
});
