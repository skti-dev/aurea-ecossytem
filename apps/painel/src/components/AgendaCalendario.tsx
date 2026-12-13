import { useLayoutEffect, useMemo, useRef } from "react";
import type { Turno } from "../lib/expediente";
import type { AcentoProfissional } from "../lib/coresProfissional";

/** Um atendimento posicionável na timeline do dia. `inicioMin`/`fimMin` = minutos do dia (hora
 * local do tenant, extraída do ISO). */
export interface AtendimentoBloco {
  reservaId: string;
  itemId: string;
  inicioMin: number;
  fimMin: number;
  titulo: string;
  sub: string;
  horaLabel: string;
  /** Pago online (agendamento/0029) ⇒ selo "Pago" no bloco. */
  pago?: boolean;
  /** 0030: o pagamento está em contestação (aberta ou consulta) — selo âmbar. */
  contestado?: boolean;
  /** 0043: o cliente não veio — cartão esmaecido e selo "Falta" (no lugar do "Pago"). */
  falta?: boolean;
}

/** O `title` do cartão, por partes (0043): hora, cliente e os estados que valem. */
function tituloDoBloco(a: AtendimentoBloco): string {
  const partes = [a.horaLabel, a.titulo];
  if (a.falta) partes.push("Falta");
  if (a.contestado) partes.push("Contestado");
  else if (a.pago) partes.push("Pago online");
  return partes.join(" · ");
}

/** Uma coluna da timeline = um profissional com seus atendimentos do dia (0012). */
export interface ColunaAgenda {
  profissionalId: string;
  profissionalNome: string;
  /** Acento de cor da coluna (só mostrado quando há mais de uma). */
  acento: AcentoProfissional;
  atendimentos: AtendimentoBloco[];
}

const emMinutos = (hhmm: string) => {
  const [h = "0", m = "0"] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
};
const rotuloHora = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}h`;

/** Altura do cabeçalho de coluna (só quando há mais de uma coluna). */
const ALTURA_CABECALHO = 28;

/** Minutos do dia ⇒ "HH:MM" (core/0048: a hora da linha do agora). */
const hm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * Timeline de UM dia para a agenda do painel (0004/0012). Empresta a fórmula de geometria da
 * `PreviaCalendario` (posição por minuto), mas desenha ATENDIMENTOS reais (blocos clicáveis).
 * Suporta N colunas — uma por profissional (0012): com uma coluna, mantém o visual por
 * profissional (sem cabeçalho); com várias ("Todos"), cada coluna ganha cabeçalho com o nome e
 * um acento de cor, e a faixa de colunas rola horizontalmente no mobile.
 *
 * O eixo de horas é a UNIÃO do expediente do dia (`turnos`, fundo tênue) com TODOS os
 * atendimentos de TODAS as colunas — assim nada é recortado, mesmo fora do expediente.
 *
 * core/0048:
 * - os blocos ganham o fundo claro da cor da coluna (o 50 da paleta; uma coluna só ⇒ `primaria-50`);
 * - `agora` (minutos no fuso do estabelecimento, só no dia de hoje — quem decide é a página): uma linha vermelha em
 *   cada coluna, a hora na régua, e os atendimentos que já terminaram um pouco apagados. Fora do eixo, sem linha;
 * - trocar de dia (`chaveDia` + `direcao`) faz a MOLDURA inteira entrar pelo lado do dia escolhido. O scroller das
 *   colunas não remonta, então a posição da rolagem horizontal se mantém. A animação (da 0047) termina sem
 *   `transform` e a classe é trocada direto no elemento, sem `key`.
 */
export function AgendaCalendario({
  colunas,
  turnos,
  onSelecionar,
  agora = null,
  rotuloDia,
  chaveDia,
  direcao = 0
}: {
  colunas: ColunaAgenda[];
  turnos: Turno[];
  onSelecionar: (reservaId: string) => void;
  /** core/0048: minutos do "agora" no fuso do estabelecimento — só quando o dia mostrado é hoje. */
  agora?: number | null;
  /** core/0048: o dia por extenso, para o `aria-label` da grade. */
  rotuloDia?: string;
  /** core/0048: muda a cada troca de dia (dispara a animação). */
  chaveDia?: string;
  /** core/0048: 1 = o dia escolhido é depois do anterior; -1 = antes; 0 = sem animação (primeira carga). */
  direcao?: 1 | -1 | 0;
}) {
  const multi = colunas.length > 1;

  const { inicio, fim, horas } = useMemo(() => {
    const marcos: number[] = [];
    for (const t of turnos) marcos.push(emMinutos(t.inicio), emMinutos(t.fim));
    for (const c of colunas)
      for (const a of c.atendimentos) marcos.push(a.inicioMin, a.fimMin);

    let ini = 8 * 60;
    let f = 18 * 60;
    if (marcos.length) {
      ini = Math.floor(Math.min(...marcos) / 60) * 60;
      f = Math.ceil(Math.max(...marcos) / 60) * 60;
    }
    if (f - ini < 60) f = ini + 60;
    const hs: number[] = [];
    for (let h = ini; h <= f; h += 60) hs.push(h);
    return { inicio: ini, fim: f, horas: hs };
  }, [turnos, colunas]);

  const total = Math.max(fim - inicio, 60);
  const pct = (m: number) => ((m - inicio) / total) * 100;
  const altura = Math.max(280, horas.length * 56);

  const semAtendimentos = colunas.every((c) => c.atendimentos.length === 0);
  // A linha só existe dentro do eixo de horas desenhado.
  const agoraNoEixo = agora != null && agora >= inicio && agora <= fim ? agora : null;

  // Troca de dia: tira e põe a classe da animação na moldura (reinicia sem remontar o scroller). Os nomes das
  // classes ficam escritos por extenso para o Tailwind gerar os keyframes.
  const molduraRef = useRef<HTMLDivElement>(null);
  const primeira = useRef(true);
  useLayoutEffect(() => {
    if (primeira.current) {
      primeira.current = false;
      return;
    }
    const el = molduraRef.current;
    if (!el || direcao === 0) return;
    el.classList.remove("animate-entra-frente", "animate-entra-tras");
    void el.offsetWidth;
    el.classList.add(direcao > 0 ? "animate-entra-frente" : "animate-entra-tras");
  }, [chaveDia, direcao]);

  return (
    <div
      ref={molduraRef}
      role="group"
      aria-label={`Agenda${rotuloDia ? ` de ${rotuloDia}` : ""}${agoraNoEixo != null ? `, agora ${hm(agoraNoEixo)}` : ""}`}
      className="rounded-forma-lg border border-gray-200 bg-white p-2"
      onAnimationEnd={(e) =>
        e.currentTarget.classList.remove("animate-entra-frente", "animate-entra-tras")
      }
    >
      <div className="flex">
        {/* Régua de horas (fixa à esquerda) */}
        <div className="flex w-10 shrink-0 flex-col">
          {multi && <div style={{ height: ALTURA_CABECALHO }} />}
          <div className="relative" style={{ height: altura }}>
            {horas.map((h) => (
              <div
                key={h}
                className="absolute right-1.5 -translate-y-1/2 text-[10.5px] tabular-nums text-gray-400"
                style={{ top: `${pct(h)}%` }}
              >
                {rotuloHora(h)}
              </div>
            ))}
            {agoraNoEixo != null && (
              <div
                aria-hidden="true"
                className="absolute right-0.5 z-10 -translate-y-1/2 rounded bg-white px-0.5 text-[10.5px] font-semibold tabular-nums text-red-600"
                style={{ top: `${pct(agoraNoEixo)}%` }}
              >
                {hm(agoraNoEixo)}
              </div>
            )}
          </div>
        </div>

        {/* Faixa de colunas (rola horizontalmente quando há muitas) */}
        <div className="min-w-0 flex-1 overflow-x-auto">
          <div className="relative flex gap-1.5">
            {colunas.length === 0 ? (
              <ColunaVazia
                multi={false}
                altura={altura}
                horas={horas}
                turnos={turnos}
                pct={pct}
                total={total}
                agora={agoraNoEixo}
              />
            ) : (
              colunas.map((col) => (
                <div
                  key={col.profissionalId}
                  className="flex min-w-[8rem] flex-1 flex-col"
                >
                  {multi && (
                    <div
                      className="flex items-center gap-1.5 truncate px-1 text-xs font-semibold"
                      style={{ height: ALTURA_CABECALHO }}
                    >
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${col.acento.ponto}`}
                        aria-hidden="true"
                      />
                      <span className={`truncate ${col.acento.texto}`}>
                        {col.profissionalNome}
                      </span>
                    </div>
                  )}

                  <div className="relative" style={{ height: altura }}>
                    {/* Linhas de hora */}
                    {horas.map((h) => (
                      <div
                        key={h}
                        className="absolute inset-x-0 border-t border-gray-100"
                        style={{ top: `${pct(h)}%` }}
                      />
                    ))}

                    {/* Faixas de expediente (fundo tênue) */}
                    {turnos.map((t, i) => (
                      <div
                        key={`exp-${i}`}
                        className="absolute inset-x-0 bg-primaria-50/70"
                        style={{
                          top: `${pct(emMinutos(t.inicio))}%`,
                          height: `${((emMinutos(t.fim) - emMinutos(t.inicio)) / total) * 100}%`
                        }}
                      />
                    ))}

                    {/* Atendimentos: fundo claro e traço da cor da coluna (contraste garantido: texto cinza-escuro) */}
                    {col.atendimentos.map((a) => {
                      const passou = agoraNoEixo != null && a.fimMin <= agoraNoEixo;
                      return (
                        <button
                          key={a.itemId}
                          type="button"
                          onClick={() => onSelecionar(a.reservaId)}
                          className={`absolute inset-x-[2px] overflow-hidden rounded-forma-sm border-l-4 px-2 py-1 text-left shadow-[0_0_0_1px_rgba(17,24,39,0.06)] ring-primaria-400/50 transition-transform duration-instante ease-saida hover:ring-2 motion-safe:active:scale-[0.97] ${
                            multi ? `${col.acento.borda} ${col.acento.fundo}` : "border-l-primaria-500 bg-primaria-50"
                          }${a.falta ? " opacity-60" : passou ? " opacity-80 saturate-50" : ""}`}
                          style={{
                            top: `${pct(a.inicioMin)}%`,
                            height: `${Math.max(((a.fimMin - a.inicioMin) / total) * 100, 6)}%`
                          }}
                          title={tituloDoBloco(a)}
                        >
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-xs font-semibold text-gray-900">
                              {a.titulo}
                            </span>
                            {/* Selo com `primaria-*`: acompanha a cor do estabelecimento (white-label). */}
                            {/* 0043: cinza (o âmbar é do "Contestado", que continua). Substitui o "Pago". */}
                            {a.falta && !a.contestado && (
                              <span className="shrink-0 rounded bg-gray-200 px-1 text-[10px] font-semibold leading-4 text-gray-700">
                                Falta
                              </span>
                            )}
                            {a.pago && !a.contestado && !a.falta && (
                              <span className="shrink-0 rounded bg-primaria-100 px-1 text-[10px] font-semibold leading-4 text-primaria-700">
                                Pago
                              </span>
                            )}
                            {/* 0030: âmbar, não `primaria` (que é o tom de sucesso). Substitui o "Pago". */}
                            {a.contestado && (
                              <span className="shrink-0 rounded bg-amber-100 px-1 text-[10px] font-semibold leading-4 text-amber-800">
                                Contestado
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] tabular-nums text-gray-600">
                            {a.horaLabel} · {a.sub}
                          </div>
                        </button>
                      );
                    })}

                    {agoraNoEixo != null && <LinhaAgora top={pct(agoraNoEixo)} />}
                  </div>
                </div>
              ))
            )}

            {/* Mensagem de vazio (sobreposta à área de timeline, abaixo do cabeçalho) */}
            {semAtendimentos && (
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center text-xs text-gray-400"
                style={{ top: multi ? ALTURA_CABECALHO : 0 }}
              >
                Nenhum atendimento neste dia.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A linha do "agora" (core/0048, C12): vermelha, com um ponto no começo. Decorativa — a hora vai no `aria-label`. */
function LinhaAgora({ top }: { top: number }) {
  return (
    <div
      aria-hidden="true"
      data-linha-agora
      className="pointer-events-none absolute inset-x-0 z-[5] border-t-2 border-red-500"
      style={{ top: `${top}%` }}
    >
      <span className="absolute -left-1 -top-[5px] h-2 w-2 rounded-full bg-red-500" />
    </div>
  );
}

/** Coluna de fundo quando não há nenhum profissional com atendimento (só grade + expediente). */
function ColunaVazia({
  altura,
  horas,
  turnos,
  pct,
  total,
  agora
}: {
  multi: boolean;
  altura: number;
  horas: number[];
  turnos: Turno[];
  pct: (m: number) => number;
  total: number;
  agora: number | null;
}) {
  return (
    <div className="flex min-w-[8rem] flex-1 flex-col">
      <div className="relative" style={{ height: altura }}>
        {horas.map((h) => (
          <div
            key={h}
            className="absolute inset-x-0 border-t border-gray-100"
            style={{ top: `${pct(h)}%` }}
          />
        ))}
        {turnos.map((t, i) => (
          <div
            key={`exp-${i}`}
            className="absolute inset-x-0 bg-primaria-50/70"
            style={{
              top: `${pct(emMinutos(t.inicio))}%`,
              height: `${((emMinutos(t.fim) - emMinutos(t.inicio)) / total) * 100}%`
            }}
          />
        ))}
        {agora != null && <LinhaAgora top={pct(agora)} />}
      </div>
    </div>
  );
}
