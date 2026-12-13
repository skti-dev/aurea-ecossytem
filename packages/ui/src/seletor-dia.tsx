import * as React from "react";
import { cn } from "./cn.js";

/** Um dia na faixa. Presentacional: rótulos já formatados pelo consumidor. */
export interface DiaSelecionavel {
  /** Id estável do dia, ex.: "2026-08-20". Key/seleção; NUNCA derivar de `new Date()` (fuso). */
  chave: string;
  /** Rótulo curto do dia da semana, ex.: "qua". */
  diaSemana: string;
  /** Dia do mês, ex.: "20". */
  diaMes: string;
  /** Mês curto, ex.: "ago" — mostrado quando muda o mês ao longo da faixa. */
  mes?: string;
  /** Default true. `false` => esmaecido e não clicável (sem disponibilidade). */
  selecionavel?: boolean;
  /** Ponto/realce de "tem conteúdo" (horário no #1, atendimento no #6). */
  marcado?: boolean;
  /**
   * core/0048 (#226): é o dia de hoje no fuso do estabelecimento — quem sabe é o consumidor (o componente nunca calcula
   * data). Só o `visual="novo"` usa; no visual atual é ignorado.
   */
  hoje?: boolean;
}

/** core/0048: `"atual"` (padrão) é a faixa de antes, pixel a pixel; `"novo"` é o da repaginação (#226). */
export type VisualSeletorDia = "atual" | "novo";

/**
 * Faixa horizontal rolável de datas (estilo Calendly) — o seletor de dia único do grupo C
 * (agendar #1, painel #6 e #10). Presentacional: recebe dias já rotulados e o dia
 * selecionado; emite `onSelecionar(chave)`. Sem rede, sem fuso, sem tenant.
 *
 * No mobile rola por toque; no desktop o arraste não rola, então mostramos **setas** quando
 * há overflow. Opcionalmente aceita `onCarregarInicio`/`onCarregarFim` para "carregar mais"
 * dias nas pontas (usado pela agenda do painel). Cor do tenant via classes `primaria-*`.
 */
export function SeletorDia({
  dias,
  selecionado,
  onSelecionar,
  onCarregarInicio,
  onCarregarFim,
  carregando,
  className,
  visual = "atual"
}: {
  dias: DiaSelecionavel[];
  selecionado: string | null;
  onSelecionar: (chave: string) => void;
  /** Se dado, mostra um botão "+" no início da faixa para carregar dias anteriores. */
  onCarregarInicio?: () => void;
  /** Se dado, mostra um botão "+" no fim da faixa para carregar mais dias. */
  onCarregarFim?: () => void;
  /** Desabilita os botões de "carregar mais" enquanto busca. */
  carregando?: boolean;
  className?: string;
  /**
   * core/0048 (#226): `"novo"` = dia escolhido em tinta escura, ponto na cor da loja nos marcados, o dia de hoje com
   * borda colorida e o rótulo "hoje". Sem a prop, a faixa é exatamente a de antes (D2 da 0047).
   */
  visual?: VisualSeletorDia;
}) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [noInicio, setNoInicio] = React.useState(true);
  const [noFim, setNoFim] = React.useState(true);

  const atualizarBordas = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setNoInicio(el.scrollLeft <= 1);
    setNoFim(el.scrollLeft + el.clientWidth >= el.scrollWidth - 1);
  }, []);

  React.useEffect(() => {
    atualizarBordas();
    const el = scrollRef.current;
    if (!el) return;
    el.addEventListener("scroll", atualizarBordas, { passive: true });
    window.addEventListener("resize", atualizarBordas);
    return () => {
      el.removeEventListener("scroll", atualizarBordas);
      window.removeEventListener("resize", atualizarBordas);
    };
  }, [atualizarBordas, dias]);

  // Mantém o dia selecionado visível (ex.: ao clicar "Hoje" ou trocar de dia).
  React.useEffect(() => {
    const el = scrollRef.current;
    const ativo = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !ativo) return;
    const c = el.getBoundingClientRect();
    const a = ativo.getBoundingClientRect();
    const delta = a.left + a.width / 2 - (c.left + c.width / 2);
    if (Math.abs(delta) > 1) el.scrollBy({ left: delta, behavior: "smooth" });
  }, [selecionado, dias]);

  function rolar(direcao: -1 | 1) {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: direcao * el.clientWidth * 0.8, behavior: "smooth" });
  }

  const rolavel = !(noInicio && noFim);

  return (
    <div className={cn("flex items-center gap-1", className)}>
      {rolavel && (
        <button
          type="button"
          onClick={() => rolar(-1)}
          disabled={noInicio}
          aria-label="Dias anteriores"
          className="shrink-0 rounded-full border border-gray-200 p-1 text-gray-500 transition-opacity hover:bg-gray-100 disabled:opacity-30"
        >
          <Chevron dir="esquerda" />
        </button>
      )}

      <div
        ref={scrollRef}
        className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="listbox"
        aria-label="Escolha o dia"
      >
        {onCarregarInicio && (
          <CarregarMais
            rotulo="Dias anteriores"
            onClick={onCarregarInicio}
            carregando={carregando}
          />
        )}

        {dias.map((d) => {
          const selecionavel = d.selecionavel ?? true;
          const ativo = selecionado === d.chave;
          if (visual === "novo")
            return (
              <DiaNovo
                key={d.chave}
                dia={d}
                ativo={ativo}
                selecionavel={selecionavel}
                onSelecionar={onSelecionar}
              />
            );
          return (
            <button
              key={d.chave}
              type="button"
              role="option"
              aria-selected={ativo}
              disabled={!selecionavel}
              onClick={() => onSelecionar(d.chave)}
              className={cn(
                "flex w-14 shrink-0 flex-col items-center rounded-xl border px-1 py-2 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                ativo
                  ? "border-primaria-500 bg-primaria-500 text-sobre-primaria"
                  : "border-gray-200 text-gray-700 hover:border-primaria-400"
              )}
            >
              {d.mes && (
                <span
                  className={cn(
                    "text-[10px] font-medium uppercase leading-none",
                    ativo ? "text-sobre-primaria opacity-80" : "text-gray-400"
                  )}
                >
                  {d.mes}
                </span>
              )}
              <span
                className={cn(
                  "text-[11px] capitalize leading-tight",
                  ativo ? "text-sobre-primaria opacity-90" : "text-gray-500"
                )}
              >
                {d.diaSemana}
              </span>
              <span className="text-lg font-semibold leading-tight">{d.diaMes}</span>
              {/* Ponto de "tem conteúdo" — escondido quando o dia está ativo (já em destaque). */}
              <span
                className={cn(
                  "mt-0.5 h-1 w-1 rounded-full",
                  d.marcado && !ativo ? "bg-primaria-500" : "bg-transparent"
                )}
                aria-hidden="true"
              />
            </button>
          );
        })}

        {onCarregarFim && (
          <CarregarMais rotulo="Mais dias" onClick={onCarregarFim} carregando={carregando} />
        )}
      </div>

      {rolavel && (
        <button
          type="button"
          onClick={() => rolar(1)}
          disabled={noFim}
          aria-label="Próximos dias"
          className="shrink-0 rounded-full border border-gray-200 p-1 text-gray-500 transition-opacity hover:bg-gray-100 disabled:opacity-30"
        >
          <Chevron dir="direita" />
        </button>
      )}
    </div>
  );
}

/**
 * Um dia no visual novo (core/0048, #226). Altura mínima fixa (o dia que mostra o mês cresce sem pular a faixa), o
 * ponto sempre presente (transparente sem marca) para a altura não variar, e a transição inclui `transform` para o
 * toque escalar suave. Mesmo `role`/`aria-selected` do visual atual — o auto-centro da faixa depende dele.
 */
function DiaNovo({
  dia: d,
  ativo,
  selecionavel,
  onSelecionar
}: {
  dia: DiaSelecionavel;
  ativo: boolean;
  selecionavel: boolean;
  onSelecionar: (chave: string) => void;
}) {
  const hoje = d.hoje === true;
  return (
    <button
      type="button"
      role="option"
      aria-selected={ativo}
      aria-current={hoje ? "date" : undefined}
      disabled={!selecionavel}
      onClick={() => onSelecionar(d.chave)}
      className={cn(
        "flex min-h-16 w-[3.25rem] shrink-0 flex-col items-center justify-center gap-0.5 rounded-forma-md border px-1 py-1.5 text-center transition-[color,background-color,border-color,transform] duration-rapida ease-saida motion-safe:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40",
        ativo
          ? "border-gray-900 bg-gray-900 text-white"
          : hoje
            ? "border-primaria-300 bg-white text-gray-800 hover:border-primaria-400"
            : "border-gray-200 bg-white text-gray-800 hover:border-primaria-300"
      )}
    >
      {d.mes && (
        <span
          className={cn(
            "text-[10px] font-semibold uppercase leading-none tracking-wide",
            ativo ? "text-white/70" : "text-gray-400"
          )}
        >
          {d.mes}
        </span>
      )}
      <span
        className={cn(
          "text-[11px] font-semibold uppercase leading-tight tracking-wide",
          ativo ? "text-white/80" : hoje ? "text-primaria-700" : "text-gray-500"
        )}
      >
        {hoje ? "hoje" : d.diaSemana}
      </span>
      <span className="font-titulo text-lg font-semibold leading-tight tabular-nums">{d.diaMes}</span>
      <span
        data-ponto-dia
        className={cn(
          "h-[5px] w-[5px] rounded-full",
          d.marcado ? (ativo ? "bg-white" : "bg-primaria-500") : "bg-transparent"
        )}
        aria-hidden="true"
      />
    </button>
  );
}

/** Botão "+" nas pontas da faixa para carregar mais dias. */
function CarregarMais({
  rotulo,
  onClick,
  carregando
}: {
  rotulo: string;
  onClick: () => void;
  carregando?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={carregando}
      aria-label={rotulo}
      title={rotulo}
      className="flex w-10 shrink-0 flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 text-gray-400 transition-colors hover:border-primaria-400 hover:text-primaria-600 disabled:opacity-40"
    >
      <span className="text-lg leading-none">＋</span>
    </button>
  );
}

function Chevron({ dir }: { dir: "esquerda" | "direita" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {dir === "esquerda" ? <path d="m15 18-6-6 6-6" /> : <path d="m9 18 6-6-6-6" />}
    </svg>
  );
}
