/**
 * Testes da Edge saude-relogio: roda o handler real contra um PostgREST falso local. Não acessa a internet nem produção.
 *   deno test -A supabase/tests/edge_saude_relogio_test.ts
 */
import { assert, assertEquals } from "jsr:@std/assert@1.0.13";

type Linha = Record<string, unknown>;
const tabelas: Record<string, unknown> = {};
const rpcs: Record<string, unknown> = {};
const inseridos: { tabela: string; linha: Linha }[] = [];
const consultas: string[] = [];
const ERRO = Symbol("erro");

const servidor = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, async (req) => {
  const u = new URL(req.url);
  const nome = u.pathname.replace("/rest/v1/", "");
  consultas.push(`${req.method} ${nome}${u.search}`);
  const h = { "Content-Type": "application/json" };
  if (nome.startsWith("rpc/")) {
    const v = rpcs[nome.slice(4)];
    return v === ERRO ? new Response(JSON.stringify({ message: "função não existe", code: "PGRST202" }), { status: 404, headers: h }) : new Response(JSON.stringify(v ?? []), { headers: h });
  }
  if (req.method === "POST") { inseridos.push({ tabela: nome, linha: await req.json() }); return new Response(null, { status: 201 }); }
  if (req.method === "PATCH") return new Response(null, { status: 204 });
  const v = tabelas[nome];
  if (v === ERRO) return new Response(JSON.stringify({ message: "tabela não existe", code: "PGRST205" }), { status: 404, headers: h });
  if (req.method === "HEAD") return new Response(null, { headers: { "Content-Range": `0-0/${v ?? 0}` } });
  const unico = req.headers.get("accept")?.includes("vnd.pgrst.object");
  const todas = (Array.isArray(v) ? v : []) as Linha[];
  const lista = u.searchParams.has("segredo_hash") ? todas.slice(0, 1) : todas; // um aparelho por segredo
  if (unico) return lista.length ? new Response(JSON.stringify(lista[0]), { headers: h }) : new Response(JSON.stringify({ code: "PGRST116", details: "0 rows", message: "" }), { status: 406, headers: h });
  return new Response(JSON.stringify(lista), { headers: h });
});
Deno.env.set("SUPABASE_URL", `http://127.0.0.1:${(servidor.addr as Deno.NetAddr).port}`);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "teste");

let handler: (r: Request) => Promise<Response>;
const original = Deno.serve;
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (h: typeof handler) => { handler = h; return {}; };
await import("../functions/saude-relogio/index.ts");
// deno-lint-ignore no-explicit-any
(Deno as any).serve = original;

// deno-lint-ignore no-explicit-any
async function chamar(acao: string, extra: Linha = {}): Promise<{ status: number; r: any }> {
  const res = await handler(new Request("http://x/", { method: "POST", body: JSON.stringify({ acao, segredo: "s".repeat(40), ...extra }) }));
  return { status: res.status, r: await res.json() };
}
const dia = (menos: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - menos * 86_400_000));
const APNEIA = { uid: "apneia:1", tipo: "apneia", sinal: "DETECTED", registrado_em: "2026-10-05T10:15:00Z", fonte: "Samsung Health Monitor", estado: "pendente", informado_em: null, nota: null };

/** Cenário sintético: sono contraditório, sem nota, apneia detectada, mínimas baixas em 12 de 14 noites, relógio e celular atrasados. */
function cenario() {
  for (const k of Object.keys(tabelas)) delete tabelas[k];
  for (const k of Object.keys(rpcs)) delete rpcs[k];
  inseridos.length = 0; consultas.length = 0;
  const velho = new Date(Date.now() - 20 * 3_600_000).toISOString();
  tabelas.saude_dispositivos = [
    { id: "d1", workspace_id: "w1", profile_id: "p1", nome: "Galaxy Watch 6", ultimo_envio_em: velho, diagnostico: {} },
    { id: "d2", nome: "Celular", ultimo_envio_em: velho, diagnostico: { ultima_sync: velho, otimizacao_bateria: false } },
  ];
  // 20 noites: mínima 84 em todas, menos as de 4 e 10 dias atrás (88) e as de fora da janela de 14 dias
  rpcs.saude_noites = Array.from({ length: 20 }, (_, i) => ({ noite: dia(19 - i), fc_repouso: 60, vfc_noturna: i === 19 ? null : 40, janelas: 70, spo2_media: 95, spo2_min: [4, 10].includes(19 - i) ? 88 : 84 }));
  rpcs.saude_sono = [
    { uid: "sono:a", noite: dia(1), dormido_min: 400, duracao_min: 430, qualidade: "bom", estado: "finalizado" },
    { uid: "sono:b", noite: dia(0), dormido_min: 40, duracao_min: 430, qualidade: "suspeito", estado: "finalizado", motivo: "Samsung Health marcou 300 min acordado (70% da noite)" },
  ];
  rpcs.saude_radar = [{ noite: dia(0), fc: 68, fc_normal: 60, vfc: 30, vfc_normal: 40, base: 12, nivel: "normal" }];
  rpcs.saude_prontidao = { dia: dia(0), score: null, nivel: null, confianca: null, algoritmo: "prontidao-v2", avaliacao: "insuficiente", entradas: { estado_nota: "sinais_insuficientes" }, sono: { estado: "contraditorio", motivo: "Samsung Health marcou 300 min acordado (70% da noite)" } };
  rpcs.saude_treinos_painel = { treinos: [] };
  rpcs.saude_treinos_detectados = [{ inicio: "2026-10-06T14:00:00Z", fim: "2026-10-06T14:22:00Z", minutos: 15, fc_media: 110, fc_max: 120 }];
  rpcs.saude_achados = [APNEIA];
  tabelas.saude_bpm_minuto = 17;
}

Deno.test("critérios 1 e 2: apneia vem com fonte e data, fora do limite de dois itens, e nada é cortado", async () => {
  cenario();
  const { r } = await chamar("hoje");
  assertEquals(r.achados, [APNEIA]);
  assertEquals(r.atencao.length, 2, "app 1.0.2 continua com 2");
  const ids = r.atencao_todos.map((x: Linha) => x.id);
  assertEquals(ids, ["sono-dado", "fc", "vfc", "spo2", "sync-relogio", "sync-celular"]);
});

Deno.test("critério 3: SpO₂ conta exatamente 14 dias, só noites com medição, sem afirmar duração nem gravidade", async () => {
  cenario();
  let { r } = await chamar("hoje");
  const t = r.atencao_todos.find((x: Linha) => x.id === "spo2");
  assert(t.evidencia.includes("12 de 14 noites com medição"), t.evidencia);
  assert(t.evidencia.includes("não informa quanto a queda durou"));
  assert(t.evidencia.includes("triagem de apneia"));
  assert(!/teste de apneia/.test(t.evidencia), "não manda fazer um teste que já deu positivo");
  (rpcs.saude_noites as Linha[]).filter((_, i) => i >= 15).forEach((n) => { n.spo2_min = null; });
  ({ r } = await chamar("hoje"));
  assert(r.atencao_todos.find((x: Linha) => x.id === "spo2").evidencia.includes("8 de 9 noites com medição"));
  assert(consultas.some((c) => c.startsWith("POST rpc/saude_noites")));
});

Deno.test("critério 4: sono suspeito sem duração na série, com o original acessível", async () => {
  cenario();
  const { r } = await chamar("hoje");
  const hoje = r.serie.noites.at(-1), ontem = r.serie.noites.at(-2);
  assertEquals([hoje.sono_h, hoje.sono_h_bruto, hoje.sono_qualidade], [null, 0.67, "suspeito"]);
  assertEquals(ontem.sono_h, 6.67);
  assert(!JSON.stringify(r.atencao_todos).includes("foi calculada sem ele"));
  const s = await chamar("sono");
  assertEquals(s.r.noite.dormido_min, 40, "detalhe mantém o valor importado");
});

Deno.test("critério 5: atividade separa decorrido, minutos com FC no limiar e minutos sem leitura", async () => {
  cenario();
  let { r } = await chamar("hoje");
  const t = r.treinos[0];
  assertEquals([t.decorrido_min, t.minutos, t.limiar_fc, t.sem_leitura_min], [22, 15, 100, 5]);
  tabelas.saude_bpm_minuto = ERRO;
  ({ r } = await chamar("hoje"));
  assertEquals(r.treinos[0].sem_leitura_min, null, "erro na contagem não vira zero");
});

Deno.test("compatibilidade: todas as chaves que o celular 1.0.2 e o relógio 0.9.10 leem continuam na resposta", async () => {
  cenario();
  const { r } = await chamar("hoje");
  for (const k of ["ok", "sincronizacao", "sono_noite", "serie", "normais", "atencao", "semana", "radar", "noite", "sono", "spo2", "energia", "prontidao", "passos", "corpo", "treinos", "agora"]) assert(k in r, k);
  assert("minutos" in r.treinos[0] && "partes" in r.treinos[0] && "palpite" in r.treinos[0]);
  assertEquals(r.serie.noites.length, 10);
  const e = await chamar("enviar", { bpm: [], estado: { versao: "0.9.10", bateria: 80 } });
  assertEquals(e.status, 200);
  assertEquals(e.r.prontidao.score, null, "relógio recebe nota nula (Tile esconde)");
});

Deno.test("servidor sem a saude25 aplicada: a Edge nova não quebra", async () => {
  cenario();
  rpcs.saude_achados = ERRO;
  tabelas.saude_acompanhamentos = ERRO;
  const { status, r } = await chamar("hoje");
  assertEquals([status, r.ok, r.achados, "sono_confirmacao" in r], [200, true, null, false]);
});

Deno.test("acompanhar: grava o que a pessoa informou e recusa o que não existe", async () => {
  cenario();
  assertEquals((await chamar("acompanhar", { alvo: "achado", alvo_id: "apneia:1", resposta: "em_acompanhamento", nota: " consulta " })).status, 200);
  assertEquals(inseridos.filter((x) => x.tabela === "saude_acompanhamentos").map((x) => x.linha), [
    { workspace_id: "w1", profile_id: "p1", alvo: "achado", alvo_id: "apneia:1", resposta: "em_acompanhamento", nota: "consulta" },
  ]);
  assertEquals((await chamar("acompanhar", { alvo: "achado", alvo_id: "apneia:999", resposta: "avaliado" })).status, 404);
  assertEquals((await chamar("acompanhar", { alvo: "achado", alvo_id: "apneia:1", resposta: "curado" })).status, 400);
  assertEquals((await chamar("acompanhar", { alvo: "sono", alvo_id: "ontem", resposta: "dormi_normal" })).status, 400);
  assertEquals((await chamar("acompanhar", { alvo: "sono", alvo_id: dia(0), resposta: "dormi_normal" })).status, 200);
  tabelas.saude_dispositivos = [];
  assertEquals((await chamar("acompanhar", { alvo: "sono", alvo_id: dia(0), resposta: "nao_sei" })).status, 403);
});

Deno.test("sono chega atrasado pelo celular: a nota nova é recalculada e gravada no histórico", async () => {
  cenario();
  tabelas.saude_prontidao_hist = [{ score: null, confianca: null, algoritmo: "prontidao-v2", entradas: { estado_nota: "aguardando_sono" } }];
  rpcs.saude_prontidao = { dia: dia(0), score: 72, nivel: "moderado", confianca: "media", algoritmo: "prontidao-v2", entradas: { estado_nota: "final" }, sono: {} };
  const { r } = await chamar("enviar", { samsung: [{ uid: "sono:z", tipo: "sono", inicio: Date.now() - 8 * 3_600_000, fim: Date.now() - 3_600_000, dados: { nota: 70 } }] });
  assertEquals(r.prontidao.score, 72);
  const h = inseridos.filter((x) => x.tabela === "saude_prontidao_hist");
  assertEquals([h.length, h[0].linha.score], [1, 72]);
});

Deno.test({ name: "encerra o servidor falso", sanitizeOps: false, sanitizeResources: false, fn: async () => { await servidor.shutdown(); } });
