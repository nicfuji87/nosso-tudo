import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AchadosSaude } from "@/components/saude/achados-saude";
import { ProntidaoSaude } from "@/components/saude/prontidao-saude";
import { contarMinimas, mapearAchados, tempoDetectado, textoEstado, tituloAchado, tituloProntidao, type Achado, type Avaliacao } from "@/lib/saude/achados";
import type { Prontidao } from "@/lib/saude/dados";

const apneia = (estado: Achado["estado"] = "pendente"): Achado => ({ uid: "apneia:1", tipo: "apneia", sinal: "DETECTED", registradoEm: "2026-10-05T10:15:00Z", fonte: "Samsung Health Monitor", estado, informadoEm: null, nota: null });
const prontidao = (score: number | null, nivel: Prontidao["nivel"], avaliacao: Avaliacao | null): Prontidao => ({
  score, nivel, avaliacao, base: null, calibrando: false, fatores: [], notaProvisoria: false, carga: { aguda: 0, cronicaSemana: null, razao: null },
  sono: { horas: null, estado: null, fonte: null, acordar: null, deitar: null, regularidadeMin: null, noites: 0 },
});

describe("achados", () => {
  it("critério 1: mostra apneia com fonte, data e orientação", () => {
    const h = renderToStaticMarkup(createElement(AchadosSaude, { achados: [apneia()] }));
    for (const t of ["Apneia do sono: sinais detectados", "Samsung Health Monitor", "05/10/2026", "07:15", "não é diagnóstico", "médico"]) expect(h).toContain(t);
  });
  it("em acompanhamento continua visível; avaliado sai do destaque; servidor antigo não mostra nada", () => {
    expect(renderToStaticMarkup(createElement(AchadosSaude, { achados: [apneia("em_acompanhamento")] }))).toContain("informou que está acompanhando");
    expect(renderToStaticMarkup(createElement(AchadosSaude, { achados: [apneia("avaliado")] }))).toBe("");
    expect(renderToStaticMarkup(createElement(AchadosSaude, { achados: mapearAchados({ data: null, error: { code: "PGRST202" } }) }))).toBe("");
  });
  it("nenhum estado sugere resolução clínica nem muda o resultado", () => {
    for (const e of ["pendente", "em_acompanhamento", "avaliado"] as const) {
      expect(tituloAchado(apneia(e))).toBe("Apneia do sono: sinais detectados");
      expect(textoEstado(apneia(e))).not.toMatch(/resolvid|descartad|tratad|curad|negativ/i);
    }
  });
});

describe("prontidão", () => {
  it("critério 8: sem nota não há nível em nenhuma situação", () => {
    for (const a of ["insuficiente", "parcial", "calibracao", null] as const) {
      const h = renderToStaticMarkup(createElement(ProntidaoSaude, { p: prontidao(null, null, a), recuperacoes: [] }));
      expect(h).not.toMatch(/seu padrão<|Pode puxar|Treino moderado/);
      expect(h).toContain("—");
    }
    expect(tituloProntidao({ score: null, nivel: null, avaliacao: "parcial" })).toBe("Avaliação parcial, sem nota");
  });
  it("com nota é experimental e não recomenda treino", () => {
    const h = renderToStaticMarkup(createElement(ProntidaoSaude, { p: prontidao(90, "alto", "experimental_provisoria"), recuperacoes: [] }));
    expect(h).toContain("experimental");
    expect(h).toContain("referência provisória");
    expect(h).not.toMatch(/Pode puxar|Treino moderado|pegar leve/);
  });
});

describe("medições", () => {
  it("critério 3: conta só noites medidas", () => {
    expect(contarMinimas([{ spo2Min: 84 }, { spo2Min: 88 }, { spo2Min: null }, { spo2Min: 87 }])).toEqual({ baixas: 2, medidas: 3 });
  });
  it("critério 5: separa decorrido, limiar e lacunas", () => {
    const t = { inicio: "2026-10-06T14:00:00Z", fim: "2026-10-06T14:22:00Z", minutos: 15 };
    expect(tempoDetectado({ ...t, semLeitura: 5 })).toBe("22 min decorridos · 15 min com FC ≥ 100 · 5 min sem leitura");
    expect(tempoDetectado({ ...t, semLeitura: null })).not.toContain("sem leitura");
  });
});
