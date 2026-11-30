/**
 * Testes da saude25 num Postgres embarcado (PGlite), com dados sintéticos. Não toca em produção.
 *   deno test -A supabase/tests/saude25_test.ts
 * As funções de leitura (radar, sono, noites…) são substituídas por tabelas de exemplo; saude_prontidao e saude_achados são as reais.
 */
import { PGlite } from "npm:@electric-sql/pglite@0.3.14";
import { assert, assertEquals } from "jsr:@std/assert@1.0.13";

const raiz = new URL("../", import.meta.url);
const ler = (p: string) => Deno.readTextFileSync(new URL(p, raiz)).replaceAll("\r\n", "\n");
const MIG = ler("migrations/20261130184628_saude25_lote1.sql");
const ROLLBACK = ler("rollback/saude25_rollback.sql");
/** md5 de pg_get_functiondef(saude_prontidao) em produção, lido em 30/11/2026 (saude24). */
const MD5_PRODUCAO = "a7564f15d94ab9d583bbd274c7a24530";
const WS = "00000000-0000-0000-0000-000000000001";
const OUTRO = "00000000-0000-0000-0000-000000000002";

const BASE = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE TABLE workspaces (id uuid primary key);
INSERT INTO workspaces VALUES ('${WS}'), ('${OUTRO}');
CREATE FUNCTION user_workspaces() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$ SELECT current_setting('teste.ws', true)::uuid $$;
CREATE TABLE saude_eventos (workspace_id uuid, tipo text, inicio timestamptz, fim timestamptz, descartado boolean default false);
CREATE TABLE saude_bpm_minuto (workspace_id uuid, minuto timestamptz);
CREATE TABLE saude_vfc_janelas (workspace_id uuid, inicio timestamptz, cobertura real, rmssd_ms real);
CREATE TABLE saude_samsung (dispositivo_id uuid, workspace_id uuid, uid text, tipo text, inicio timestamptz, fim timestamptz,
  dados jsonb default '{}', atualizado_em timestamptz default now(), PRIMARY KEY (dispositivo_id, uid));
ALTER TABLE saude_samsung ENABLE ROW LEVEL SECURITY;
CREATE POLICY p ON saude_samsung FOR SELECT USING (workspace_id IN (SELECT user_workspaces()));
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
CREATE TABLE fx_radar (noite date, fc real, fc_normal real, fc_fora boolean, vfc real, vfc_normal real, vfc_fora boolean, temp real, temp_normal real,
  temp_fora boolean, sinais int, base int, doente boolean, nivel text, spo2 real, spo2_normal real, spo2_fora boolean);
CREATE FUNCTION saude_radar(uuid, text) RETURNS SETOF fx_radar LANGUAGE sql STABLE AS $$ SELECT * FROM fx_radar $$;
CREATE TABLE fx_sono (uid text, noite date, inicio timestamptz, fim timestamptz, duracao_min int, dormido_min int, estado text, qualidade text, motivo text);
CREATE FUNCTION saude_sono(uuid, int, text) RETURNS SETOF fx_sono LANGUAGE sql STABLE AS $$ SELECT * FROM fx_sono $$;
CREATE TABLE fx_noites (noite date, fc_repouso real, vfc_noturna real, temp_pele real, sono_inicio timestamptz);
CREATE FUNCTION saude_noites(uuid, int, text) RETURNS SETOF fx_noites LANGUAGE sql STABLE AS $$ SELECT * FROM fx_noites $$;
CREATE FUNCTION saude_resumo_intervalos(uuid, timestamptz[], timestamptz[]) RETURNS TABLE (idx int, carga int) LANGUAGE sql STABLE AS $$ SELECT 1, 0 WHERE false $$;
CREATE TABLE fx_envio (em timestamptz);
CREATE FUNCTION saude_relogio_ultimo_envio(uuid) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT max(em) FROM fx_envio $$;
CREATE TABLE fx_agora (t timestamptz);
CREATE FUNCTION agora_teste() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT t FROM fx_agora $$;
`;

async function banco() {
  const db = new PGlite();
  await db.exec(BASE);
  return db;
}
/** Carrega a migração com o relógio controlado pelo teste (só now() da prontidão muda). */
async function comMigracao() {
  const db = await banco();
  const i = MIG.indexOf("CREATE OR REPLACE FUNCTION public.saude_prontidao(");
  await db.exec(MIG.slice(0, i));
  await db.exec(MIG.slice(i).replaceAll("now()", "agora_teste()"));
  return db;
}
type Noite = { fc?: number | null; vfc?: number | null; sono?: "bom" | "suspeito" | "parcial" | null; baseFc?: number; baseVfc?: number; agora?: string; radarBase?: number };
// deno-lint-ignore no-explicit-any
async function prontidao(db: PGlite, n: Noite): Promise<any> {
  const { fc = 62, vfc = 34, sono = "bom", baseFc = 25, baseVfc = 25, agora = "2026-12-10 09:00-03", radarBase = 25 } = n;
  await db.exec(`TRUNCATE fx_radar, fx_sono, fx_noites, fx_envio, fx_agora;
    INSERT INTO fx_agora VALUES ('${agora}'); INSERT INTO fx_envio VALUES ('2026-12-10 08:50-03');`);
  if (fc != null || vfc != null) {
    await db.query(`INSERT INTO fx_radar (noite, fc, fc_normal, vfc, vfc_normal, base, nivel) VALUES ('2026-12-10', $1, 63, $2, 33, $3, 'normal')`, [fc, vfc, radarBase]);
  }
  if (sono) {
    await db.query(`INSERT INTO fx_sono VALUES ('sono:x', '2026-12-10', '2026-12-09 22:30-03', '2026-12-10 05:30-03', 420, $1, $2, $3, $4)`,
      [sono === "suspeito" ? 40 : 390, sono === "parcial" ? "parcial" : "finalizado", sono === "suspeito" ? "suspeito" : "bom", sono === "suspeito" ? "Samsung Health marcou 300 min acordado (70% da noite)" : null]);
  }
  for (let k = 1; k <= Math.max(baseFc, baseVfc); k++) {
    await db.query(`INSERT INTO fx_noites VALUES ('2026-12-10'::date - $1::int, $2, $3, NULL, NULL)`, [k, k <= baseFc ? 62 : null, k <= baseVfc ? 33 : null]);
  }
  const r = await db.query<{ r: unknown }>(`SELECT saude_prontidao('${WS}', 'America/Sao_Paulo') r`);
  return r.rows[0].r;
}

Deno.test("rollback devolve exatamente a função de produção (md5)", async () => {
  const db = await banco();
  await db.exec(MIG);
  await db.exec(`INSERT INTO saude_acompanhamentos (workspace_id, alvo, alvo_id, resposta) VALUES ('${WS}', 'achado', 'apneia:1', 'em_acompanhamento')`);
  await db.exec(ROLLBACK);
  const r = await db.query<{ m: string; n: number }>(`SELECT md5(pg_get_functiondef('saude_prontidao(uuid,text)'::regprocedure)) m, (SELECT count(*)::int FROM saude_acompanhamentos) n`);
  assertEquals(r.rows[0].m, MD5_PRODUCAO);
  assertEquals(r.rows[0].n, 1, "o que a pessoa informou sobrevive ao rollback");
});

Deno.test("migração pode ser reaplicada sem perder dados", async () => {
  const db = await banco();
  await db.exec(MIG);
  await db.exec(`INSERT INTO saude_acompanhamentos (workspace_id, alvo, alvo_id, resposta) VALUES ('${WS}', 'sono', '2026-10-06', 'dormi_normal')`);
  await db.exec(MIG);
  assertEquals((await db.query(`SELECT * FROM saude_acompanhamentos`)).rows.length, 1);
});

Deno.test("critério 8: menos de 3 sinais nunca tem nota nem nível, em qualquer combinação", async () => {
  const db = await comMigracao();
  for (const fc of [62, null]) for (const vfc of [34, null]) for (const sono of ["bom", "suspeito", "parcial", null] as const) {
    for (const agora of ["2026-12-10 02:00-03", "2026-12-10 06:30-03", "2026-12-10 14:00-03"]) {
      const p = await prontidao(db, { fc, vfc, sono, agora });
      const n = (fc != null ? 1 : 0) + (vfc != null ? 1 : 0) + (sono === "bom" ? 1 : 0);
      if (n < 3) {
        assertEquals([p.score, p.nivel, p.confianca, p.nota_provisoria], [null, null, null, false], JSON.stringify({ fc, vfc, sono, agora }));
        assertEquals(p.avaliacao, n === 2 ? "parcial" : "insuficiente");
        assertEquals(p.entradas.sinais, null, "sem nota não manda 'sinais' (texto do celular 1.0.2)");
      } else assert(typeof p.score === "number");
    }
  }
});

Deno.test("base por indicador: 7 e 21 valem para FC e VFC separadamente", async () => {
  const db = await comMigracao();
  const casos: [number, number, string, boolean][] = [
    [6, 25, "calibracao", false], [25, 6, "calibracao", false], [7, 7, "experimental_provisoria", true],
    [25, 20, "experimental_provisoria", true], [20, 25, "experimental_provisoria", true], [21, 21, "experimental", true],
  ];
  for (const [baseFc, baseVfc, esperado, nota] of casos) {
    const p = await prontidao(db, { baseFc, baseVfc });
    assertEquals(p.avaliacao, esperado, `${baseFc}/${baseVfc}`);
    assertEquals(p.score != null, nota);
    assertEquals(p.referencia_provisoria, Math.min(baseFc, baseVfc) < 21);
    assertEquals([p.entradas.base_fc, p.entradas.base_vfc], [baseFc, baseVfc]);
  }
});

Deno.test("noites de doença não contam na base", async () => {
  const db = await comMigracao();
  await db.exec(`INSERT INTO saude_eventos (workspace_id, tipo, inicio) VALUES ('${WS}', 'doenca', '2026-12-05 12:00-03')`);
  const p = await prontidao(db, { baseFc: 10, baseVfc: 10 });
  assertEquals(p.entradas.base_fc, 5, "03 a 07/12 ficam fora");
  assertEquals(p.avaliacao, "calibracao");
});

Deno.test("sono chega atrasado: sem nota antes, nota final recalculada depois", async () => {
  const db = await comMigracao();
  const antes = await prontidao(db, { sono: null, agora: "2026-12-10 06:30-03" });
  assertEquals([antes.score, antes.avaliacao, antes.estado_nota], [null, "parcial", "aguardando_sono"]);
  const parcial = await prontidao(db, { sono: "parcial", agora: "2026-12-10 06:40-03" });
  assertEquals([parcial.score, parcial.avaliacao], [null, "parcial"]);
  const depois = await prontidao(db, { agora: "2026-12-10 07:52-03" });
  assertEquals([depois.estado_nota, depois.avaliacao, typeof depois.score], ["final", "experimental", "number"]);
});

Deno.test("critério 4: noite contraditória sem duração confiável, com o original preservado", async () => {
  const db = await comMigracao();
  const p = await prontidao(db, { vfc: null, sono: "suspeito" });
  assertEquals(p.sono.horas, null);
  assertEquals(p.sono.horas_brutas, 0.67);
  assertEquals(p.sono.estado, "contraditorio");
  assertEquals(p.qualidade.sono.estado, "contraditorio");
  assertEquals(p.qualidade.vfc.disponivel, false);
  const so = await prontidao(db, { sono: "suspeito" });
  assertEquals(so.qualidade.vfc.disponivel, true, "sono suspeito não implica VFC indisponível");
});

Deno.test("critério 9: com 3 sinais e base, a nota é a mesma da versão em produção", async () => {
  const novo = await comMigracao();
  const velho = await banco();
  await velho.exec(ROLLBACK.replaceAll("now()", "agora_teste()"));
  for (const [fc, vfc] of [[62, 34], [70, 34], [62, 20], [75, 15], [63.4, 29.5]]) {
    const a = await prontidao(velho, { fc, vfc }), b = await prontidao(novo, { fc, vfc });
    assertEquals([b.score, b.nivel, b.confianca, b.estado_nota], [a.score, a.nivel, a.confianca, a.estado_nota]);
  }
});

Deno.test("achados: resultado original intacto, estado independente e sobrevive à sincronização", async () => {
  const db = await banco();
  await db.exec(MIG);
  const aparelho = "00000000-0000-0000-0000-0000000000aa", trocado = "00000000-0000-0000-0000-0000000000bb";
  const sincronizar = (d: string, uid: string, sinal: string, em: string) =>
    db.query(`INSERT INTO saude_samsung (dispositivo_id, workspace_id, uid, tipo, inicio, dados) VALUES ($1, '${WS}', $2, 'apneia', $3, jsonb_build_object('sinal', $4::text))
      ON CONFLICT (dispositivo_id, uid) DO UPDATE SET dados = excluded.dados, atualizado_em = now()`, [d, uid, em, sinal]);
  const achados = async () => (await db.query<Record<string, unknown>>(`SELECT *, registrado_em::text AS reg FROM saude_achados('${WS}')`)).rows;
  await sincronizar(aparelho, "apneia:1", "DETECTED", "2026-10-05 07:15-03");
  assertEquals((await achados())[0].estado, "pendente");
  await db.exec(`INSERT INTO saude_acompanhamentos (workspace_id, alvo, alvo_id, resposta, nota) VALUES ('${WS}', 'achado', 'apneia:1', 'em_acompanhamento', 'consulta marcada')`);
  await sincronizar(aparelho, "apneia:1", "DETECTED", "2026-10-05 07:15-03"); // sincroniza de novo
  await sincronizar(trocado, "apneia:1", "DETECTED", "2026-10-05 07:15-03"); // celular pareado de novo
  await sincronizar(aparelho, "apneia:2", "NOT_DETECTED", "2026-12-20 07:00-03"); // negativo posterior não apaga o positivo
  let a = await achados();
  assertEquals([a.length, a[0].uid, a[0].sinal, a[0].estado, a[0].nota], [1, "apneia:1", "DETECTED", "em_acompanhamento", "consulta marcada"]);
  await db.exec(`INSERT INTO saude_acompanhamentos (workspace_id, alvo, alvo_id, resposta) VALUES ('${WS}', 'achado', 'apneia:1', 'avaliado')`);
  a = await achados();
  assertEquals([a.length, a[0].sinal, a[0].estado], [1, "DETECTED", "avaliado"], "avaliado não remove o achado");
  assertEquals((await db.query(`SELECT 1 FROM saude_acompanhamentos`)).rows.length, 2, "histórico das respostas preservado");
});

Deno.test("acompanhamento: só respostas válidas; usuário lê só o seu espaço e não escreve", async () => {
  const db = await banco();
  await db.exec(MIG);
  const falha = async (sql: string) => { try { await db.exec(sql); return false; } catch { return true; } };
  assert(await falha(`INSERT INTO saude_acompanhamentos (workspace_id, alvo, alvo_id, resposta) VALUES ('${WS}', 'achado', 'x', 'curado')`));
  assert(await falha(`INSERT INTO saude_acompanhamentos (workspace_id, alvo, alvo_id, resposta) VALUES ('${WS}', 'sono', 'x', 'avaliado')`));
  await db.exec(`INSERT INTO saude_acompanhamentos (workspace_id, alvo, alvo_id, resposta) VALUES ('${WS}', 'sono', '2026-10-06', 'dormi_normal'), ('${OUTRO}', 'sono', '2026-10-06', 'dormi_mal');
    INSERT INTO saude_samsung (dispositivo_id, workspace_id, uid, tipo, inicio, dados) VALUES (gen_random_uuid(), '${OUTRO}', 'apneia:9', 'apneia', now(), '{"sinal":"DETECTED"}');
    SET teste.ws = '${WS}'; SET ROLE authenticated;`);
  assertEquals((await db.query(`SELECT * FROM saude_acompanhamentos`)).rows.length, 1);
  assertEquals((await db.query(`SELECT * FROM saude_achados('${OUTRO}')`)).rows.length, 0, "achado de outro espaço não vaza");
  assert(await falha(`INSERT INTO saude_acompanhamentos (workspace_id, alvo, alvo_id, resposta) VALUES ('${WS}', 'sono', '2026-10-06', 'nao_sei')`));
  assert(await falha(`DELETE FROM saude_acompanhamentos`));
  await db.exec(`RESET ROLE; SET ROLE anon`);
  assert(await falha(`SELECT * FROM saude_achados('${WS}')`));
});
