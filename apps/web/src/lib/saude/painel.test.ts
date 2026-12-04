import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProntidaoSaude } from "@/components/saude/prontidao-saude";
import { acharRelogio, consultasComErro, horasDeSono, lerBase, marcaFator, semMedirDesde } from "@/lib/saude/painel";

// dados sintéticos
const rel = { nome: "Galaxy Watch 6", modelo: "SM-R945F", noPulso: true, carregando: false, ultimaLeituraEm: "2026-10-05T20:21:00Z", ultimoEnvioEm: "2026-10-05T20:22:00Z" };
const cel = { ...rel, nome: "Celular (Galaxy S25 Ultra)", modelo: "samsung SM-S938B" };

describe("sem medir", () => {
  it("leitura em dia no envio não vira alerta, por mais que o próximo envio demore", () => expect(semMedirDesde(rel)).toBeNull());
  it("parado antes do envio continua alertando", () => {
    expect(semMedirDesde({ ...rel, ultimoEnvioEm: "2026-10-05T20:37:00Z" })).toBe(rel.ultimaLeituraEm);
    expect(semMedirDesde({ ...rel, ultimoEnvioEm: "2026-10-05T20:36:00Z" })).toBeNull(); // 15 min exatos
  });
  it("carregando, fora do pulso ou sem dados não alerta", () => {
    const tarde = { ...rel, ultimoEnvioEm: "2026-10-05T22:00:00Z" };
    for (const d of [{ ...tarde, carregando: true }, { ...tarde, noPulso: false }, { ...tarde, noPulso: null }, { ...tarde, ultimaLeituraEm: null }, { ...tarde, ultimoEnvioEm: null }, null]) {
      expect(semMedirDesde(d)).toBeNull();
    }
  });
});

describe("aparelhos e consultas", () => {
  it("o relógio é achado em qualquer ordem e nunca é o celular", () => {
    expect(acharRelogio([cel, rel])).toBe(rel);
    expect(acharRelogio([rel, cel])).toBe(rel);
    expect(acharRelogio([cel])).toBeNull();
  });
  it("lista só o que falhou", () => {
    expect(consultasComErro({ aparelhos: { error: { code: "42501" } }, noites: { error: null } })).toEqual(["aparelhos"]);
  });
  it("base por indicador só quando o servidor informa as duas", () => {
    expect(lerBase({ base_fc: 12, base_vfc: 10 })).toEqual({ fc: 12, vfc: 10 });
    for (const e of [null, {}, { base_fc: 12 }]) expect(lerBase(e)).toBeNull();
  });
});

describe("prontidão", () => {
  it("sem nota não mostra desconto", () => {
    expect(marcaFator({ efeito: -4 }, false)).toBe("•");
    expect(marcaFator({ efeito: -4 }, true)).toBe("−4");
    expect(marcaFator({ efeito: 0 }, true)).toBe("ok");
    expect(marcaFator({ efeito: 0, aviso: true }, false)).toBe("!");
  });
  it("na tela: sem nota, sem número de desconto e sem promessa de condicionamento", () => {
    const h = renderToStaticMarkup(createElement(ProntidaoSaude, {
      p: {
        score: null, base: null, nivel: null, avaliacao: "insuficiente", calibrando: false, notaProvisoria: false, fatores: [{ sinal: "repouso", texto: "Repouso 61 bpm (normal 60)", efeito: -4 }],
        carga: { aguda: 0, cronicaSemana: null, razao: null }, sono: { horas: null, estado: null, fonte: null, acordar: null, deitar: null, regularidadeMin: null, noites: 0 },
      },
      recuperacoes: [{ ts: "2026-10-05T10:00:00Z", modalidade: "Caminhada", queda1: 15 }],
    }));
    expect(h).not.toContain("−4");
    expect(h).toContain("Repouso 61 bpm");
    expect(h).not.toMatch(/melhor o condicionamento/);
    expect(h).toContain("Queda estimada da FC após exercício");
  });
});

describe("noite curta", () => {
  const n = { inicio: "2026-10-05T01:00:00Z", fim: "2026-10-05T08:15:00Z", fonte: "samsung" as string | null };
  it("com o Samsung Health usa o tempo dormido, não o tempo na cama", () => {
    expect(horasDeSono({ ...n, dormidoH: 4.5, estadoSono: "finalizado" })).toEqual({ horas: 4.5, dormido: true });
  });
  it("sono inconsistente ou sem duração dormida não vira aviso", () => {
    expect(horasDeSono({ ...n, dormidoH: 0.7, estadoSono: "contraditorio" })).toBeNull();
    expect(horasDeSono({ ...n, dormidoH: null, estadoSono: "parcial" })).toBeNull();
  });
  it("estimado pelo batimento usa a janela, avisando que é estimativa", () => {
    expect(horasDeSono({ ...n, fonte: "batimento", dormidoH: null, estadoSono: null })).toEqual({ horas: 7.25, dormido: false });
  });
});
