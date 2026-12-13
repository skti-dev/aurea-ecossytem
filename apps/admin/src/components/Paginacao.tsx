import { MAX_PAGINA_ADMIN } from "@aurea/contracts";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@aurea/ui";
import { passouDoTeto, ultimaPagina } from "../lib/paginacao.js";

interface Props {
  pagina: number;
  porPagina: number;
  total: number;
  aoMudar: (pagina: number) => void;
  /** Rótulo do que está sendo contado, no plural. Ex.: "estabelecimentos". */
  rotulo: string;
}

/** Navegação de páginas, compartilhada pela lista de estabelecimentos e pela trilha. */
export function Paginacao({ pagina, porPagina, total, aoMudar, rotulo }: Props) {
  // core/0043 (#128): a última página respeita o teto da api.
  const ultima = ultimaPagina(total, porPagina);
  const primeiroDaPagina = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
  const ultimoDaPagina = Math.min(pagina * porPagina, total);

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
        <span>
          {total === 0
            ? `Nenhum ${rotulo.replace(/s$/, "")} encontrado`
            : `${primeiroDaPagina}–${ultimoDaPagina} de ${total} ${rotulo}`}
        </span>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pagina <= 1}
            onClick={() => aoMudar(pagina - 1)}
            className="gap-1"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
            Anterior
          </Button>
          <span className="tabular-nums">
            {pagina} / {ultima}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pagina >= ultima}
            onClick={() => aoMudar(pagina + 1)}
            className="gap-1"
          >
            Próxima
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {passouDoTeto(total, porPagina) && (
        <p className="text-xs text-gray-500">
          Mostrando até a página {MAX_PAGINA_ADMIN.toLocaleString("pt-BR")} — use os filtros para chegar ao resto.
        </p>
      )}
    </div>
  );
}
