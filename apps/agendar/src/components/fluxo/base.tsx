import { Esqueleto } from "@aurea/ui";
import { mensagemDeErro } from "../../lib/format";
import { CARTAO } from "./estilo";

/** Um passo do fluxo: cartão com o título e, quando há para onde voltar, o botão redondo de voltar. */
export function Secao({
  titulo,
  onVoltar,
  children
}: {
  titulo: string;
  onVoltar?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className={`flex flex-col gap-4 ${CARTAO}`}>
      <div className="flex min-h-10 items-center gap-2.5">
        {onVoltar && (
          <button
            type="button"
            onClick={onVoltar}
            aria-label="Voltar"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gray-50 text-gray-700 ring-1 ring-gray-200 transition duration-instante ease-saida hover:bg-gray-100 motion-safe:active:scale-[0.94]"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
        )}
        <h2 className="font-titulo text-[22px] font-bold leading-tight tracking-tight text-gray-900">{titulo}</h2>
      </div>
      {children}
    </section>
  );
}

/** Carregando (core/0047): o esqueleto com a forma da lista, no lugar do texto "Carregando…". */
export const Carregando = ({ linhas = 3, altura = 64, colunas }: { linhas?: number; altura?: number; colunas?: 3 | 4 }) => (
  <Esqueleto linhas={linhas} altura={altura} colunas={colunas} />
);

export const Vazio = ({ texto }: { texto: string }) => (
  <p className="rounded-forma-md bg-gray-50 px-4 py-6 text-center text-sm text-gray-500">{texto}</p>
);

/**
 * Aviso de erro da ação (hold/confirmar). `role="alert"`: o leitor de tela anuncia na hora. Com `tremer`, chega com um
 * tremor curto (só com movimento liberado) — quem chama troca a `key` para tremer de novo no mesmo erro.
 */
export function AvisoErro({ texto, tremer = false }: { texto: string; tremer?: boolean }) {
  return (
    <p
      className={`rounded-forma-md bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700 ring-1 ring-red-100 ${
        tremer ? "motion-safe:animate-treme" : ""
      }`}
      role="alert"
    >
      {texto}
    </p>
  );
}

/** Estado de erro de uma busca, com detalhe amigável e ação de "tentar novamente". */
export function ErroBusca({
  texto,
  erro,
  onRetry,
  tentando
}: {
  texto: string;
  erro: unknown;
  onRetry: () => void;
  tentando: boolean;
}) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-forma-md bg-red-50 p-4 ring-1 ring-red-100">
      <p className="text-sm font-semibold text-red-700">{texto}</p>
      <p className="text-xs text-red-600">{mensagemDeErro(erro)}</p>
      <button
        onClick={onRetry}
        disabled={tentando}
        className="mt-1 min-h-11 rounded-forma-botao border border-red-300 bg-white px-4 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
      >
        {tentando ? "Tentando…" : "Tentar novamente"}
      </button>
    </div>
  );
}
