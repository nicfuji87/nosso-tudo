/** Regras de apresentação do painel de saúde, sem acesso a banco (testáveis). */

export interface EstadoAparelho {
  nome: string; noPulso: boolean | null; carregando: boolean | null; ultimaLeituraEm: string | null; ultimoEnvioEm: string | null;
}

const ehCelular = (d: { nome: string; modelo?: string | null }) => /celular|phone/i.test(d.nome) || /SM-S|phone/i.test(d.modelo ?? "");

/** O relógio (nunca o celular). */
export const acharRelogio = <T extends { nome: string; modelo?: string | null }>(ds: T[]): T | null => ds.find((d) => !ehCelular(d)) ?? null;

const MIN_SEM_LEITURA = 15;

/**
 * Horário da última leitura quando o relógio estava no pulso e já não media NO MOMENTO DO ENVIO; senão null.
 * O relógio envia a cada 30 min: comparar a leitura com a hora atual acusava "sem medir" em quase todo intervalo entre envios.
 */
export function semMedirDesde(d: EstadoAparelho | null | undefined): string | null {
  if (!d || d.noPulso !== true || d.carregando || !d.ultimaLeituraEm || !d.ultimoEnvioEm) return null;
  const parado = new Date(d.ultimoEnvioEm).getTime() - new Date(d.ultimaLeituraEm).getTime();
  return parado > MIN_SEM_LEITURA * 60_000 ? d.ultimaLeituraEm : null;
}

/** Marca do fator na prontidão. Sem nota não existe desconto para mostrar. */
export function marcaFator(f: { efeito: number; aviso?: boolean }, temNota: boolean): string {
  if (f.aviso) return "!";
  if (!temNota) return "•";
  return f.efeito < 0 ? `−${-f.efeito}` : "ok";
}

/** Noites de referência que a prontidão usa, por indicador; null = servidor que não informa. */
export interface BaseRef { fc: number; vfc: number }
export function lerBase(entradas: unknown): BaseRef | null {
  const e = (entradas ?? {}) as Record<string, unknown>;
  return typeof e.base_fc === "number" && typeof e.base_vfc === "number" ? { fc: e.base_fc, vfc: e.base_vfc } : null;
}

/**
 * Duração para o aviso de noite curta. Com o sono do Samsung Health, vale o tempo DORMIDO (o mesmo da prontidão);
 * o tempo na cama inclui o acordado e dava números diferentes na mesma tela. Sono inconsistente não vira aviso.
 */
export function horasDeSono(n: { dormidoH: number | null; estadoSono: string | null; inicio: string; fim: string; fonte: string | null }): { horas: number; dormido: boolean } | null {
  if (n.estadoSono === "contraditorio") return null;
  if (n.fonte === "samsung" && n.dormidoH != null) return { horas: n.dormidoH, dormido: true };
  if (n.fonte === "samsung") return null; // sessão do Samsung ainda sem duração dormida
  return { horas: (new Date(n.fim).getTime() - new Date(n.inicio).getTime()) / 3_600_000, dormido: false };
}

/** Nomes das consultas que falharam: uma falha não pode parecer "sem dados". */
export const consultasComErro = (rs: Record<string, { error: unknown }>): string[] => Object.entries(rs).filter(([, r]) => r.error).map(([k]) => k);
