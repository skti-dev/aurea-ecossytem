import type { ReactNode } from "react";

/**
 * Cabeçalho de página do painel (core/0053): o título `h1` e o subtítulo que a Agenda ganhou na repaginação (0048, C9),
 * agora num componente para as outras telas seguirem o mesmo padrão. `acoes` fica à direita, sem encolher.
 */
export function CabecalhoPagina({
  titulo,
  subtitulo,
  acoes
}: {
  titulo: string;
  subtitulo?: ReactNode;
  acoes?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-titulo text-2xl font-bold tracking-tight text-gray-900">{titulo}</h1>
        {subtitulo && <p className="mt-0.5 text-sm text-gray-500">{subtitulo}</p>}
      </div>
      {acoes}
    </div>
  );
}
