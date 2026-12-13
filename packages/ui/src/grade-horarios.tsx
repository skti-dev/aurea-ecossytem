import * as React from "react";
import { cn } from "./cn.js";

/** Um horário selecionável na grade. Presentacional: rótulo já formatado pelo consumidor. */
export interface HorarioSelecionavel {
  /** Id estável (ex.: o ISO `inicio`). Usado em key e no callback. */
  chave: string;
  /** Texto exibido, ex.: "09:00". */
  rotulo: string;
  /** Não clicável (ex.: horário atual do reagendamento). */
  desabilitado?: boolean;
  /** Tooltip opcional (ex.: "Adiantar para este horário"). */
  titulo?: string;
  /** Acento primária (ex.: horário anterior "adiantar" no reagendar). */
  destacado?: boolean;
  /**
   * Texto pequeno sob o rótulo (agendamento/0044: o preço promocional com o cheio riscado). ReactNode para o riscado;
   * ausente = o botão de sempre.
   */
  detalhe?: React.ReactNode;
}

/** Período do dia de um rótulo `HH:MM` (core/0047): manhã antes das 12h, tarde até as 18h, noite daí em diante. */
export type PeriodoDoDia = "manha" | "tarde" | "noite";

export const ROTULO_PERIODO: Record<PeriodoDoDia, string> = { manha: "Manhã", tarde: "Tarde", noite: "Noite" };

/** `null` quando o rótulo não começa por uma hora `HH:MM` válida — o horário cai num grupo sem título. */
export function periodoDoHorario(rotulo: string): PeriodoDoDia | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(rotulo.trim());
  if (!m) return null;
  const h = Number(m[1]);
  if (h > 23 || Number(m[2]) > 59) return null;
  return h < 12 ? "manha" : h < 18 ? "tarde" : "noite";
}

/**
 * Grade responsiva de horários por duração — peça compartilhada do grupo C (agendar #1 e
 * reagendar #10). Presentacional: recebe horários já formatados e emite `onEscolher(chave)`;
 * não faz rede nem conhece fuso/tenant. Cor do tenant via classes `primaria-*` literais.
 */
export function GradeHorarios({
  horarios,
  selecionado,
  onEscolher,
  colunas = 3,
  className,
  agruparPorPeriodo = false
}: {
  horarios: HorarioSelecionavel[];
  selecionado?: string | null;
  onEscolher: (chave: string) => void;
  colunas?: 3 | 4;
  className?: string;
  /**
   * core/0047 (agendar): agrupa em Manhã/Tarde/Noite, sem grupo vazio, com o visual novo (horário indisponível
   * tracejado, o escolhido preenchido com um pulso). Desligado (padrão), a grade é exatamente a de antes — o
   * reagendar do painel não passa a prop.
   */
  agruparPorPeriodo?: boolean;
}) {
  const classeGrade = cn("grid gap-2", colunas === 4 ? "grid-cols-4" : "grid-cols-3", className);
  const botao = (h: HorarioSelecionavel) => {
    const ativo = selecionado === h.chave;
    return (
          <button
            key={h.chave}
            type="button"
            disabled={h.desabilitado}
            title={h.titulo}
            aria-pressed={agruparPorPeriodo ? ativo : undefined}
            onClick={() => onEscolher(h.chave)}
            className={cn(
              agruparPorPeriodo
                ? "min-h-11 rounded-forma-sm border py-2 text-sm font-semibold tabular-nums transition duration-rapida ease-saida motion-safe:active:scale-[0.97] disabled:cursor-not-allowed disabled:border-dashed disabled:bg-transparent disabled:text-gray-400"
                : "rounded-md border py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
              agruparPorPeriodo
                ? ativo
                  ? "border-primaria-500 bg-primaria-500 text-sobre-primaria motion-safe:animate-pulso"
                  : h.destacado
                    ? "border-primaria-400 bg-white text-primaria-600"
                    : "border-gray-200 bg-white text-gray-800 hover:border-primaria-400"
                : ativo
                  ? "border-primaria-500 bg-primaria-50 text-primaria-600"
                  : h.destacado
                    ? "border-primaria-400 text-primaria-600 hover:bg-primaria-50"
                    : "border-gray-200 text-gray-700 hover:border-primaria-400"
            )}
          >
            {h.detalhe ? (
              <span className="flex flex-col items-center leading-tight">
                <span>{h.rotulo}</span>
                <span className="mt-0.5 text-xs font-normal">{h.detalhe}</span>
              </span>
            ) : (
              h.rotulo
            )}
          </button>
    );
  };

  if (!agruparPorPeriodo) {
    return <div className={classeGrade}>{horarios.map(botao)}</div>;
  }

  const grupos = new Map<PeriodoDoDia | null, HorarioSelecionavel[]>();
  for (const h of horarios) {
    const p = periodoDoHorario(h.rotulo);
    grupos.set(p, [...(grupos.get(p) ?? []), h]);
  }
  const ordem: Array<PeriodoDoDia | null> = ["manha", "tarde", "noite", null];
  return (
    <div className="flex flex-col gap-4">
      {ordem
        .filter((p) => (grupos.get(p)?.length ?? 0) > 0)
        .map((p) => (
          <section key={p ?? "outros"} className="flex flex-col gap-2" aria-label={p ? ROTULO_PERIODO[p] : undefined}>
            {p && (
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">{ROTULO_PERIODO[p]}</h3>
            )}
            <div className={classeGrade}>{grupos.get(p)!.map(botao)}</div>
          </section>
        ))}
    </div>
  );
}
