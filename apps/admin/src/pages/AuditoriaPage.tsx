import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { X } from "lucide-react";
import { Esqueleto } from "@aurea/ui";
import { AcaoAuditoria, type ListarAuditoriaQuery } from "@aurea/contracts";
import { useAuditoria } from "../hooks/useAuditoria.js";
import { Aviso, Card, inputClass } from "../components/campos.js";
import { ListaAuditoria, ROTULOS_ACAO } from "../components/ListaAuditoria.js";
import { Paginacao } from "../components/Paginacao.js";
import { textoDoErro } from "../lib/textosErro.js";

const POR_PAGINA = 20;

/**
 * **L4** — a trilha da plataforma.
 *
 * ## ⚠️ Por que não existe um seletor de estabelecimento aqui
 *
 * Seria o reflexo óbvio: um `<select>` alimentado por `GET /admin/tenants`. Mas aquela rota é
 * paginada com teto de `MAX_POR_PAGINA` (100), então o seletor **truncaria em silêncio** assim
 * que a plataforma passasse de 100 clientes — e um filtro que esconde opções sem avisar é pior
 * que filtro nenhum, porque quem não encontra conclui que não há registro.
 *
 * O caminho para olhar um estabelecimento é entrar nele e abrir a aba **Trilha**: mesma
 * chamada, mesmo componente, sem teto. Quando se chega de lá, esta tela mostra um chip com o
 * identificador e um "×" para limpar.
 *
 * ## O que só aparece aqui
 *
 * Os eventos de autenticação do admin têm `tenantId: null` — login recusado, e-mail inexistente,
 * conta bloqueada. Numa aba dentro de um estabelecimento eles seriam **invisíveis**, e são
 * justamente o que uma trilha de administração existe para mostrar.
 */
export function AuditoriaPage() {
  const [params, setParams] = useSearchParams();
  const [pagina, setPagina] = useState(1);
  const [acao, setAcao] = useState<AcaoAuditoria | "">("");

  const tenantId = params.get("tenantId") ?? undefined;

  const query: ListarAuditoriaQuery = {
    pagina,
    porPagina: POR_PAGINA,
    ...(acao ? { acao } : {}),
    ...(tenantId ? { tenantId } : {})
  };

  const { data, isPending, error } = useAuditoria(query);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-titulo text-2xl font-semibold tracking-tight text-gray-900">Trilha</h1>
        <p className="text-sm text-gray-500">
          Toda ação de administração e toda tentativa de entrada.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {/* Fica `<select>` nativo de propósito (core/0012): são 10 ações fixas de um enum, e o
            nativo já é acessível de fábrica. Trocar por combobox aqui é custo sem ganho.
            ⚠️ Não confundir com o comentário do topo deste arquivo, que é sobre o filtro de
            *estabelecimento* e continua valendo por razão de verdade, não de componente: um
            combobox alimentado por `GET /admin/tenants` truncaria no mesmo teto de 100 — só que
            com caixa de busca, o que é pior, porque busca sugere que o que não aparece não existe. */}
        <select
          className={`${inputClass} sm:max-w-xs`}
          value={acao}
          onChange={(e) => {
            setAcao(e.target.value as AcaoAuditoria | "");
            setPagina(1);
          }}
        >
          <option value="">Todas as ações</option>
          {AcaoAuditoria.options.map((opcao) => (
            <option key={opcao} value={opcao}>
              {ROTULOS_ACAO[opcao]}
            </option>
          ))}
        </select>

        {tenantId && (
          <span className="inline-flex items-center gap-2 rounded-full bg-gray-200 px-3 py-1 text-sm text-gray-700">
            Estabelecimento <span className="font-mono text-xs">{tenantId.slice(0, 8)}…</span>
            <button
              type="button"
              aria-label="Remover o filtro de estabelecimento"
              className="grid place-items-center rounded-full p-0.5 text-gray-500 hover:bg-gray-300 hover:text-gray-900"
              onClick={() => {
                params.delete("tenantId");
                setParams(params, { replace: true });
                setPagina(1);
              }}
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </span>
        )}
      </div>

      {error && <Aviso tom="erro">{textoDoErro(error)}</Aviso>}

      {isPending ? (
        <Card>
          <Esqueleto linhas={7} altura={36} />
        </Card>
      ) : (
        data && (
          <Card className="space-y-3">
            <ListaAuditoria itens={data.itens} />
            <Paginacao
              pagina={data.pagina}
              porPagina={data.porPagina}
              total={data.total}
              aoMudar={setPagina}
              rotulo="registros"
            />
          </Card>
        )
      )}
    </div>
  );
}
