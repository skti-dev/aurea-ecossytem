import { mensagemDeErro } from "../../lib/format";

/** 0025 (R2): a escolha não vale mais no servidor. Tentar de novo não resolve; escolher, sim. */
/**
 * 0052 (D5): o que mudou numa escolha, uma linha por mudança. Sem nenhuma achada (a lista ainda não recarregou, ou a
 * mudança é outra), o aviso geral.
 */
export function ListaMudancas({ mudancas, className = "" }: { mudancas: string[]; className?: string }) {
  if (mudancas.length === 0) {
    return <span className={`block text-xs font-medium text-amber-800 ${className}`}>As opções deste serviço mudaram.</span>;
  }
  return (
    <ul className={`list-disc pl-4 text-xs font-medium text-amber-800 ${className}`}>
      {/* Índice como chave: duas opções homônimas dão o mesmo texto. */}
      {mudancas.map((m, i) => (
        <li key={i}>{m}</li>
      ))}
    </ul>
  );
}

export function OpcoesMudaram({
  erro,
  mudancas,
  onEscolherDeNovo
}: {
  erro: unknown;
  mudancas: string[];
  onEscolherDeNovo: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-forma-md border border-amber-100 bg-amber-50 p-4">
      <p className="text-sm font-medium text-amber-800">{mensagemDeErro(erro)}</p>
      {mudancas.length > 0 && <ListaMudancas mudancas={mudancas} />}
      <button
        onClick={onEscolherDeNovo}
        className="mt-1 min-h-11 rounded-forma-botao border border-amber-300 bg-white px-4 text-sm font-medium text-amber-800 hover:bg-amber-100"
      >
        Escolher de novo
      </button>
    </div>
  );
}

