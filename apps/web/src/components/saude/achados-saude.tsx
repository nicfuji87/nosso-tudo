import { Stethoscope } from "lucide-react";
import { textoEstado, tituloAchado, type Achado } from "@/lib/saude/achados";

const TZ = "America/Sao_Paulo";
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: TZ });

/** Resultados positivos de triagem, à parte do radar de tendências pessoais. Leitura: o estado é informado pelo celular. */
export function AchadosSaude({ achados }: { achados: Achado[] | null }) {
  const abertos = (achados ?? []).filter((a) => a.estado !== "avaliado");
  if (!abertos.length) return null;
  return (
    <section aria-label="Achados que merecem avaliação médica" className="space-y-3 rounded-2xl border border-warning/40 bg-warning/[0.06] p-5 shadow-card">
      <h2 className="flex items-center gap-2 text-body font-semibold tracking-tight">
        <Stethoscope className="size-5 text-warning" /> Achados que merecem avaliação médica
      </h2>
      <ul className="space-y-2">
        {abertos.map((a) => (
          <li key={a.uid}>
            <p className="text-body-sm font-semibold">{tituloAchado(a)}</p>
            <p className="tabular text-caption text-muted-foreground">{a.fonte} · registrado em {quando(a.registradoEm)} · {textoEstado(a)}</p>
          </li>
        ))}
      </ul>
      <p className="text-caption text-muted-foreground">
        Resultado de triagem, não é diagnóstico. Leve o resultado original do Samsung Health Monitor a um médico. O radar abaixo compara só com o seu
        próprio padrão e não avalia estes achados. Com dor no peito, desmaio ou falta de ar, procure atendimento na hora.
      </p>
    </section>
  );
}
