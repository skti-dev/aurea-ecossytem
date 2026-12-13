import { Sparkles } from "lucide-react";

/**
 * Selo do plano de um recurso ("Premium") — core/0039. Pílula na cor do estabelecimento, no
 * padrão do `SeloAssinatura`.
 */
export function SeloPlano({ nome }: { nome: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-primaria-100 bg-primaria-50 px-2.5 py-1 text-xs font-medium text-primaria-600">
      <Sparkles className="h-3.5 w-3.5" aria-hidden />
      {nome}
    </span>
  );
}
