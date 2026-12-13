import { useHistoricoNome } from "../hooks/useEstabelecimento";
import { dataHoraAlteracao, notaDoTeto, rotuloAutor } from "../lib/historicoNome";

/**
 * "Alterações do nome" (core/0040, #77a) — a trilha de quem mudou o nome do estabelecimento e quando.
 *
 * **Só o dono vê:** o `CardEstabelecimento` só monta isto com `user.role === "owner"` (a api responde `403` aos
 * outros papéis). O hook mora AQUI, num componente próprio, e não no card: o card tem um `return null` antecipado, e o
 * painel não tem o lint de `react-hooks` que pegaria um hook depois dele.
 *
 * Erro de carga (inclusive o `403` de um dono rebaixado no meio da sessão) vira uma linha, sem toast: é leitura
 * secundária, e o resto do card continua funcionando.
 */
export function HistoricoNome() {
  const { data, isLoading, isError } = useHistoricoNome();

  return (
    <div className="border-t border-gray-100 pt-4">
      <p className="text-sm font-semibold text-gray-800">Alterações do nome</p>

      {isLoading && <p className="mt-2 text-sm text-gray-500">Carregando…</p>}
      {isError && <p className="mt-2 text-sm text-gray-500">Não foi possível carregar o histórico.</p>}
      {data && data.itens.length === 0 && (
        <p className="mt-2 text-sm text-gray-500">O nome nunca foi alterado.</p>
      )}

      {data && data.itens.length > 0 && (
        <>
          <ul className="mt-2 divide-y divide-gray-100">
            {data.itens.map((a, i) => (
              <li key={`${a.criadoEm}-${i}`} className="py-2 text-sm">
                <p className="break-words text-gray-800">
                  <span className="text-gray-500">{a.nomeAnterior}</span>
                  <span className="mx-1 text-gray-400" aria-hidden="true">
                    →
                  </span>
                  <span className="sr-only"> para </span>
                  <span className="font-medium">{a.nomeNovo}</span>
                </p>
                <p className="mt-0.5 text-xs text-gray-500">
                  {rotuloAutor(a.alteradoPorNome)} · {dataHoraAlteracao(a.criadoEm)}
                </p>
              </li>
            ))}
          </ul>
          {notaDoTeto(data.temMais) && (
            <p className="mt-2 text-xs text-gray-500">{notaDoTeto(data.temMais)}</p>
          )}
        </>
      )}
    </div>
  );
}
