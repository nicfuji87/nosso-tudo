import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Critério 6: o relatório médico separa triagem oficial, medição de consumo e indicador experimental. Dados sintéticos. */
const banco: { rpc: Record<string, { data: unknown; error: unknown }> } = { rpc: {} };
vi.mock("server-only", () => ({}));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/lib/auth", () => ({ getWorkspaceContext: async () => ({ workspace: { id: "w1" }, profile: { nome: "Pessoa Teste" } }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => {
    const consulta: Record<string, unknown> = { then: (ok: (v: unknown) => void) => ok({ data: [], error: null }) };
    for (const k of ["select", "eq", "is", "gte", "lte", "in", "order", "limit"]) consulta[k] = () => consulta;
    return { from: () => consulta, rpc: async (n: string) => banco.rpc[n] ?? { data: [], error: null } };
  },
}));
import RelatorioSaudePage from "./page";

const html = async () => renderToStaticMarkup(createElement("div", null, (await RelatorioSaudePage({ searchParams: {} })) as ReactElement));
const noite = (noite: string, spo2_min: number | null) => ({ noite, fc_repouso: 60, vfc_noturna: 40, temp_pele: 33, spo2_media: 95, spo2_min, sono_inicio: "2026-11-30T01:00:00Z", sono_fim: "2026-11-30T08:00:00Z" });

beforeEach(() => {
  banco.rpc = {
    saude_noites: { data: [noite("2026-11-30", 87), noite("2026-11-29", 80), noite("2026-11-20", 88), noite("2026-11-18", null)], error: null },
    saude_sono: { data: [{ noite: "2026-11-30", qualidade: "suspeito", motivo: "300 min acordado" }], error: null },
    saude_achados: { data: [{ uid: "apneia:1", tipo: "apneia", sinal: "DETECTED", registrado_em: "2026-10-05T10:15:00Z", fonte: "Samsung Health Monitor", estado: "avaliado", informado_em: "2026-12-03T12:00:00Z", nota: "Fazer polissonografia" }], error: null },
  };
});

describe("relatório médico", () => {
  it("classifica cada seção e mantém o achado original mesmo avaliado", async () => {
    const h = await html();
    for (const t of ["Triagem oficial do fabricante", "Medição de consumo", "Indicador experimental", "Informado pela pessoa"]) expect(h).toContain(t);
    for (const t of ["Apneia do sono: sinais detectados", "Samsung Health Monitor", "05/10/2026 07:15", "informou que conversou com um médico", "Fazer polissonografia", "não diagnóstico"]) expect(h).toContain(t);
    expect(h).toMatch(/ECG do relógio<span[^>]*>Indicador experimental/);
    expect(h).toMatch(/Achados de triagem<span[^>]*>Triagem oficial/);
    expect(h).toMatch(/Oxigenação no sono \(SpO₂\)<span[^>]*>Medição de consumo/);
  });
  it("SpO₂: conta só noites medidas e não afirma duração", async () => {
    const h = await html();
    expect(h).toMatch(/<b>2 de 3<\/b> noites com medição/);
    expect(h).toContain("não informa quanto a queda durou");
    expect(h).toContain("95% / 80%");
  });
  it("marca a noite de sono inconsistente", async () => {
    expect((await html()).match(/ \*<\/td>/g)?.length).toBe(1);
  });
  it("falha ao consultar achados não vira 'nenhum achado'", async () => {
    banco.rpc.saude_achados = { data: null, error: { code: "PGRST202" } };
    const h = await html();
    expect(h).toContain("Não foi possível consultar os resultados de triagem");
    expect(h).not.toContain("Nenhum resultado positivo");
  });
});
