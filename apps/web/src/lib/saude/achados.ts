/**
 * Achados de triagem do Samsung Health Monitor e apresentação da prontidão (lote 1, saude25).
 * O que a pessoa informa fica separado do resultado: nenhum estado quer dizer descartado, confirmado ou tratado.
 */
export interface Achado {
  uid: string; tipo: string; sinal: string; registradoEm: string; fonte: string;
  estado: "pendente" | "em_acompanhamento" | "avaliado"; informadoEm: string | null; nota: string | null;
}

/** null = servidor sem a saude25 (não mostra o bloco); [] = nenhum achado. */
export function mapearAchados(r: { data: unknown; error: unknown }): Achado[] | null {
  if (r.error || !Array.isArray(r.data)) return null;
  return (r.data as Record<string, unknown>[]).map((x) => ({
    uid: String(x.uid), tipo: String(x.tipo), sinal: String(x.sinal), registradoEm: String(x.registrado_em), fonte: String(x.fonte),
    estado: x.estado === "em_acompanhamento" || x.estado === "avaliado" ? x.estado : "pendente",
    informadoEm: typeof x.informado_em === "string" ? x.informado_em : null, nota: typeof x.nota === "string" ? x.nota : null,
  }));
}

export const tituloAchado = (a: Pick<Achado, "tipo" | "sinal">) =>
  a.sinal !== "DETECTED" ? "Resultado de triagem"
    : a.tipo === "apneia" ? "Apneia do sono: sinais detectados"
    : a.tipo === "ritmo_irregular" ? "Ritmo irregular: sinais detectados" : "Resultado de triagem";

export const textoEstado = (a: Pick<Achado, "estado">) =>
  a.estado === "avaliado" ? "A pessoa informou que conversou com um médico"
    : a.estado === "em_acompanhamento" ? "A pessoa informou que está acompanhando" : "Pendente de avaliação médica";

export type Avaliacao = "insuficiente" | "parcial" | "calibracao" | "experimental_provisoria" | "experimental";

/** Título do cartão. Sem nota nunca mostra nível; com nota descreve o padrão pessoal, sem indicar treino. */
export function tituloProntidao(p: { score: number | null; nivel: string | null; avaliacao: Avaliacao | null }): string {
  if (p.score == null || !p.nivel) {
    return p.avaliacao === "parcial" ? "Avaliação parcial, sem nota" : p.avaliacao === "calibracao" ? "Em calibração" : "Dados insuficientes hoje";
  }
  return p.nivel === "alto" ? "Dentro do seu padrão" : p.nivel === "moderado" ? "Um pouco abaixo do seu padrão" : "Abaixo do seu padrão";
}

/** Atividade detectada: minutos acima do limiar de FC não são "minutos ativos". */
export function tempoDetectado(t: { inicio: string; fim: string; minutos: number; semLeitura: number | null }, limiar = 100): string {
  const decorrido = Math.round((new Date(t.fim).getTime() - new Date(t.inicio).getTime()) / 60_000);
  return [`${decorrido} min decorridos`, `${t.minutos} min com FC ≥ ${limiar}`, t.semLeitura ? `${t.semLeitura} min sem leitura` : null].filter(Boolean).join(" · ");
}

/** Noites com alguma mínima de SpO₂ abaixo do limite, só entre as medidas. Não diz duração nem gravidade. */
export function contarMinimas(noites: { spo2Min: number | null }[], limite = 88): { baixas: number; medidas: number } {
  const m = noites.filter((n) => n.spo2Min != null);
  return { baixas: m.filter((n) => n.spo2Min! < limite).length, medidas: m.length };
}
