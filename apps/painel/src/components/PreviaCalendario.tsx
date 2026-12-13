import { useMemo, useState } from "react";
import { INDICE_PARA_DIA, type PorDia } from "../lib/expediente";
import { useAgendamentoConfig } from "../hooks/useAgendamentoConfig";
import { useFeriados, type Feriado } from "../hooks/useFeriados";

/** Até quantas semanas à frente dá para navegar (≈ 3 meses). */
const MAX_SEMANAS = 13;

const emMinutos = (hhmm: string) => {
  const [h = "0", m = "0"] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
};
const rotuloHora = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}h`;

const chaveData = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;

const DIAS_CURTOS = ["D", "S", "T", "Q", "Q", "S", "S"];
const mesCurto = (d: Date) =>
  d.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");

/**
 * Prévia datada de como o cliente vê os horários disponíveis: uma semana real,
 * navegável (do presente até ~3 meses à frente), com o expediente projetado,
 * "hoje" destacado e feriados nacionais sinalizados. Atualiza em tempo real.
 */
export function PreviaCalendario({ porDia }: { porDia: PorDia }) {
  const [offset, setOffset] = useState(0);
  const { data: config } = useAgendamentoConfig();
  const atendeFeriados = config?.atendeFeriadosNacionais ?? false;

  const semana = useMemo(() => {
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    const domingo = new Date(hoje);
    domingo.setDate(hoje.getDate() - hoje.getDay() + offset * 7);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(domingo);
      d.setDate(domingo.getDate() + i);
      return d;
    });
  }, [offset]);

  const anoRef = semana[0]!.getFullYear();
  const feriadosA = useFeriados(anoRef);
  const feriadosB = useFeriados(anoRef + 1);
  const mapaFeriados = useMemo(() => {
    const m = new Map<string, Feriado>();
    for (const f of [...(feriadosA.data ?? []), ...(feriadosB.data ?? [])]) {
      m.set(f.date, f);
    }
    return m;
  }, [feriadosA.data, feriadosB.data]);

  const { inicio, fim, horas } = useMemo(() => {
    const todos = Object.values(porDia).flat();
    let ini = 8 * 60;
    let f = 18 * 60;
    if (todos.length) {
      ini = Math.floor(Math.min(...todos.map((t) => emMinutos(t.inicio))) / 60) * 60;
      f = Math.ceil(Math.max(...todos.map((t) => emMinutos(t.fim))) / 60) * 60;
    }
    const hs: number[] = [];
    for (let h = ini; h <= f; h += 60) hs.push(h);
    return { inicio: ini, fim: f, horas: hs };
  }, [porDia]);

  const total = Math.max(fim - inicio, 60);
  const pct = (m: number) => ((m - inicio) / total) * 100;
  const hojeChave = chaveData(new Date());

  const ini = semana[0]!;
  const f = semana[6]!;
  const periodo =
    ini.getMonth() === f.getMonth()
      ? `${ini.getDate()} – ${f.getDate()} de ${mesCurto(f)}`
      : `${ini.getDate()} ${mesCurto(ini)} – ${f.getDate()} ${mesCurto(f)}`;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-gray-400">
          Prévia da agenda do cliente
        </p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setOffset((o) => Math.max(0, o - 1))}
            disabled={offset <= 0}
            className="rounded px-2 py-1 text-base text-gray-500 hover:bg-gray-100 disabled:opacity-30"
            aria-label="Semana anterior"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={() => setOffset(0)}
            title="Voltar para a semana atual"
            className="min-w-[130px] rounded px-2 py-1 text-center text-xs font-medium text-gray-700 hover:bg-gray-100"
          >
            {periodo}
          </button>
          <button
            type="button"
            onClick={() => setOffset((o) => Math.min(MAX_SEMANAS, o + 1))}
            disabled={offset >= MAX_SEMANAS}
            className="rounded px-2 py-1 text-base text-gray-500 hover:bg-gray-100 disabled:opacity-30"
            aria-label="Próxima semana"
          >
            ›
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-2">
        {/* Cabeçalho: dias com data real */}
        <div className="flex">
          <div className="w-8 shrink-0" />
          {semana.map((d) => {
            const chave = chaveData(d);
            const feriado = mapaFeriados.get(chave);
            const ehHoje = chave === hojeChave;
            return (
              <div
                key={chave}
                className="min-w-0 flex-1 pb-2 text-center"
                title={feriado?.name}
              >
                <div className="text-[10px] uppercase text-gray-400">
                  {DIAS_CURTOS[d.getDay()]}
                </div>
                <div
                  className={`mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-medium ${
                    ehHoje ? "bg-primaria-500 text-sobre-primaria" : "text-gray-700"
                  }`}
                >
                  {d.getDate()}
                </div>
                {feriado && (
                  <div className="mx-auto mt-0.5 h-1.5 w-1.5 rounded-full bg-amber-400" />
                )}
              </div>
            );
          })}
        </div>

        {/* Corpo: grade de horas */}
        <div className="flex" style={{ height: 220 }}>
          <div className="relative w-8 shrink-0">
            {horas.map((h) => (
              <div
                key={h}
                className="absolute right-1 -translate-y-1/2 text-[9px] text-gray-300"
                style={{ top: `${pct(h)}%` }}
              >
                {rotuloHora(h)}
              </div>
            ))}
          </div>

          {semana.map((d) => {
            const chave = chaveData(d);
            const dia = INDICE_PARA_DIA[d.getDay()]!;
            const turnos = porDia[dia];
            const feriado = mapaFeriados.get(chave);
            const fechadoPorFeriado = !!feriado && !atendeFeriados;
            return (
              <div
                key={chave}
                className={`relative min-w-0 flex-1 rounded ${
                  fechadoPorFeriado ? "bg-gray-50" : ""
                } ${d.getDay() === 0 || d.getDay() === 6 ? "" : ""}`}
              >
                {horas.map((h) => (
                  <div
                    key={h}
                    className="absolute inset-x-0 border-t border-gray-100"
                    style={{ top: `${pct(h)}%` }}
                  />
                ))}

                {fechadoPorFeriado
                  ? null
                  : turnos.map((t, i) => (
                      <div
                        key={`${t.inicio}-${i}`}
                        className="absolute inset-x-[3px] rounded-md bg-primaria-100 ring-1 ring-inset ring-primaria-400/50"
                        style={{
                          top: `${pct(emMinutos(t.inicio))}%`,
                          height: `${((emMinutos(t.fim) - emMinutos(t.inicio)) / total) * 100}%`
                        }}
                        title={`${t.inicio}–${t.fim}`}
                      />
                    ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-400">
        <span className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-primaria-100 ring-1 ring-inset ring-primaria-400/50" />
          Horário disponível (azul)
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400" />
          Feriado {atendeFeriados ? "(você atende)" : "(fechado)"}
        </span>
      </div>
    </div>
  );
}
