import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Uma consulta recusada (403) não pode virar "Conectar relógio". Dados sintéticos. */
type R = { data: unknown; error: unknown; count?: number };
const tabelas: Record<string, R> = {}, rpcs: Record<string, R> = {};
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/app/saude/actions", () => ({}));
vi.mock("@/components/saude/conectar-relogio", () => ({ ConectarRelogio: () => createElement("p", null, "Conectar relógio") }));
vi.mock("@/components/saude/diario-saude", () => ({ DiarioSaude: () => null }));
vi.mock("@/components/saude/treinos-saude", () => ({ TreinosSaude: () => null }));
vi.mock("@/components/saude/lista-relogios", () => ({ ListaRelogios: () => null }));
vi.mock("@/components/saude/graficos-saude", () => ({ GraficoBpm: () => null, GraficoNoites: () => null, MiniBateria: () => null }));
vi.mock("@/lib/auth", () => ({ getWorkspaceContext: async () => ({ workspace: { id: "w1" } }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    from: (t: string) => {
      const q: Record<string, unknown> = { then: (ok: (v: R) => void) => ok(tabelas[t] ?? { data: [], error: null, count: 0 }) };
      for (const k of ["select", "eq", "is", "gte", "lt", "lte", "in", "order", "limit", "range"]) q[k] = () => q;
      return q;
    },
    rpc: async (n: string) => rpcs[n] ?? { data: [], error: null },
  }),
}));
import SaudePage from "./page";

const html = async () => renderToStaticMarkup(createElement("div", null, (await SaudePage()) as ReactElement));
const NEGADO = { data: null, error: { code: "42501" } };
const agora = Date.now();
const iso = (min: number) => new Date(agora - min * 60_000).toISOString();
const aparelho = (nome: string, modelo: string, versao_app: string) => ({
  id: nome, nome, modelo, criado_em: iso(9999), ultimo_envio_em: iso(25), versao_app, bateria_pct: 70, carregando: false, no_pulso: true,
  ultima_leitura_em: iso(26), estado_em: iso(25), diagnostico: null,
});

beforeEach(() => {
  for (const o of [tabelas, rpcs]) for (const k of Object.keys(o)) delete o[k];
  tabelas.saude_dispositivos = { data: [aparelho("Celular", "samsung SM-S000", "9.9.9"), aparelho("Galaxy Watch 6", "SM-R000", "0.9.10")], error: null };
  rpcs.saude_prontidao = { data: { score: null, entradas: { base_fc: 12, base_vfc: 10 }, fatores: [] }, error: null };
});

describe("painel de saúde", () => {
  it("lista de aparelhos recusada: avisa e não oferece conectar", async () => {
    tabelas.saude_dispositivos = NEGADO;
    const h = await html();
    expect(h).toContain("Não foi possível carregar: aparelhos");
    expect(h).not.toContain("Conectar relógio");
  });
  it("sem aparelho de verdade: oferece conectar, sem aviso de falha", async () => {
    tabelas.saude_dispositivos = { data: [], error: null };
    const h = await html();
    expect(h).toContain("Conectar relógio");
    expect(h).not.toContain("Não foi possível carregar");
  });
  it("prontidão recusada: o resto aparece com o aviso", async () => {
    rpcs.saude_prontidao = NEGADO;
    const h = await html();
    expect(h).toContain("Não foi possível carregar: prontidão");
    expect(h).toContain("Galaxy Watch");
  });
  it("entre dois envios não acusa 'sem medir', mostra a base da prontidão e a versão do relógio", async () => {
    const h = await html();
    expect(h).not.toContain("sem medir desde");
    expect(h).toContain("12 · 10");
    expect(h).toContain("12 noites de FC e 10 de VFC");
    expect(h).toContain("app 0.9.10");
    expect(h).not.toContain("Não foi possível carregar");
  });
});
