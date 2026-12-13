import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight, Search } from "lucide-react";
import { MAX_POR_PAGINA, type ListarTenantsQuery, type TenantStatus } from "@aurea/contracts";
import { Esqueleto } from "@aurea/ui";
import { useTenants } from "../hooks/useTenants.js";
import { Aviso, Card, inputClass } from "../components/campos.js";
import { Avatar } from "../components/Avatar.js";
import { FiltroStatus } from "../components/FiltroStatus.js";
import { Paginacao } from "../components/Paginacao.js";
import { SeloAssinatura, SeloSemAssinatura, SeloStatusTenant } from "../components/Selos.js";
import { textoDoErro } from "../lib/textosErro.js";
import { deveFocarBusca } from "../lib/visual.js";

const POR_PAGINA = 20;

const data = (d: Date) => d.toLocaleDateString("pt-BR");

/** O clique na linha abre o estabelecimento, menos quando nasce no link (ele já navega) ou quando há texto selecionado. */
function deveAbrirPelaLinha(e: MouseEvent<HTMLElement>): boolean {
  if ((e.target as Element).closest("a")) return false;
  return (window.getSelection()?.toString() ?? "") === "";
}

/**
 * **L1** — a lista de estabelecimentos da plataforma.
 *
 * ⚠️ **`porPagina` é fixo em 20 e nunca vem da tela.** O teto de `MAX_POR_PAGINA` (100) existe
 * para impedir que a leitura cross-tenant mais barata da api vire exportação da base inteira
 * (`?porPagina=999999`), numa superfície que por desenho não filtra por tenant. Deixar a tela
 * escolher seria abrir a porta pelo lado de dentro.
 *
 * Desktop-first (**N4**): tabela densa em `md:` para cima, cartões empilhados abaixo.
 *
 * core/0049: a linha inteira abre o estabelecimento ao clique, mas o teclado continua com UMA parada por linha, a do
 * link do nome (a linha não tem `tabIndex`). Nenhuma leitura nova: nada de pré-carregar o detalhe no hover, que seria
 * leitura cross-tenant sem intenção (invariantes-guard).
 */
export function TenantsPage() {
  const navigate = useNavigate();
  const buscaRef = useRef<HTMLInputElement>(null);
  const [busca, setBusca] = useState("");
  const [buscaAplicada, setBuscaAplicada] = useState("");
  const [buscaComFoco, setBuscaComFoco] = useState(false);
  const [status, setStatus] = useState<TenantStatus | "">("");
  const [pagina, setPagina] = useState(1);

  // Debounce: buscar a cada tecla gastaria uma leitura cross-tenant por caractere — e cada uma
  // grava uma linha no log de leitura do `registrarLeituraAdmin`.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setBuscaAplicada(busca.trim());
      setPagina(1);
    }, 350);
    return () => window.clearTimeout(id);
  }, [busca]);

  // core/0049 (C13): "/" leva à busca. Só foca o campo: o debounce acima continua sendo quem busca.
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      const alvo = e.target instanceof HTMLElement ? e.target : null;
      // Campo a campo: as propriedades do evento são getters do protótipo, e um spread não as copiaria.
      const tecla = {
        key: e.key,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
        defaultPrevented: e.defaultPrevented,
        alvo
      };
      if (!deveFocarBusca(tecla)) return;
      e.preventDefault();
      buscaRef.current?.focus();
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, []);

  const query: ListarTenantsQuery = {
    pagina,
    porPagina: Math.min(POR_PAGINA, MAX_POR_PAGINA),
    ...(buscaAplicada ? { busca: buscaAplicada } : {}),
    ...(status ? { status } : {})
  };

  const { data: pagina_, isPending, isFetching, error } = useTenants(query);
  const buscando = busca.trim() !== buscaAplicada || (isFetching && !isPending);

  const abrir = (id: string) => navigate(`/estabelecimentos/${id}`);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-titulo text-2xl font-semibold tracking-tight text-gray-900">Estabelecimentos</h1>
        <p className="text-sm text-gray-500">Todos os clientes da plataforma.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:max-w-xs">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            ref={buscaRef}
            type="search"
            aria-label="Buscar por nome ou endereço do link"
            placeholder="Buscar por nome ou endereço do link"
            className={`${inputClass} pl-9 pr-9`}
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            onFocus={() => setBuscaComFoco(true)}
            onBlur={() => setBuscaComFoco(false)}
          />
          {buscando ? (
            <span className="absolute right-3 top-1/2 -translate-y-1/2">
              <span
                aria-hidden="true"
                className="block h-3.5 w-3.5 rounded-full border-2 border-gray-300 border-r-transparent motion-safe:animate-spin"
              />
              <span className="sr-only">Buscando…</span>
            </span>
          ) : (
            !busca &&
            !buscaComFoco && (
              <kbd
                aria-hidden="true"
                className="absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-gray-200 bg-gray-50 px-1.5 font-mono text-[11px] text-gray-400 md:block"
              >
                /
              </kbd>
            )
          )}
        </div>
        {/* core/0049 (C12): o `select` da core/0012 virou três rádios lado a lado. São três opções fixas; agora o
            filtro ligado fica à vista sem abrir nada, e o rádio nativo mantém o teclado e o leitor de tela. */}
        <FiltroStatus
          valor={status}
          aoMudar={(v) => {
            setStatus(v);
            setPagina(1);
          }}
        />
      </div>

      {error && <Aviso tom="erro">{textoDoErro(error)}</Aviso>}

      {isPending ? (
        <>
          <Card className="hidden p-3 md:block">
            <Esqueleto linhas={8} altura={44} />
          </Card>
          <div aria-hidden="true" className="md:hidden">
            <Esqueleto linhas={5} altura={76} rotulo="" />
          </div>
        </>
      ) : (
        pagina_ && (
          <>
            {/* Tabela densa: o caso otimizado (N4). Sem `overflow` a partir de `md` (a tabela cabe), para o
                cabeçalho fixar ao rolar a página; o `Card` não pode ter `overflow-hidden`, que quebraria o `sticky`. */}
            <Card className="hidden overflow-x-auto p-0 md:block md:overflow-visible">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    {["Estabelecimento", "Status", "Assinatura", "Plano", "Cliente desde"].map((t, i) => (
                      <th
                        key={t}
                        className={`sticky top-0 z-10 border-b bg-white px-4 py-2.5 font-medium ${
                          i === 0 ? "rounded-tl-forma-md" : ""
                        }`}
                      >
                        {t}
                      </th>
                    ))}
                    <th className="sticky top-0 z-10 w-10 rounded-tr-forma-md border-b bg-white">
                      <span className="sr-only">Abrir</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {pagina_.itens.map((tenant) => (
                    <tr
                      key={tenant.id}
                      onClick={(e) => {
                        if (deveAbrirPelaLinha(e)) abrir(tenant.id);
                      }}
                      className="group cursor-pointer transition-colors duration-instante hover:bg-gray-50 has-[a:focus-visible]:bg-gray-50 has-[a:focus-visible]:[&>td]:shadow-[inset_0_2px_0_#a5b4fc,inset_0_-2px_0_#a5b4fc]"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          <Avatar nome={tenant.nome} />
                          <div className="min-w-0">
                            <Link
                              to={`/estabelecimentos/${tenant.id}`}
                              className="font-medium text-gray-900 hover:text-primaria-700 focus-visible:outline-none"
                            >
                              {tenant.nome}
                            </Link>
                            <p className="text-xs text-gray-400">/{tenant.slug}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <SeloStatusTenant status={tenant.status} />
                      </td>
                      <td className="px-4 py-2.5">
                        {tenant.assinatura ? (
                          <SeloAssinatura estado={tenant.assinatura.estado} />
                        ) : (
                          <SeloSemAssinatura />
                        )}
                      </td>
                      <td className="px-4 py-2.5 capitalize text-gray-600">
                        {tenant.assinatura?.plano ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-gray-600">
                        {data(tenant.criadoEm)}
                      </td>
                      <td className="pr-3 text-gray-400">
                        <ChevronRight
                          aria-hidden="true"
                          className="h-4 w-4 opacity-0 transition-[opacity,transform] duration-rapida ease-saida group-hover:opacity-100 group-has-[a:focus-visible]:opacity-100 motion-safe:-translate-x-1 motion-safe:group-hover:translate-x-0"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pagina_.itens.length === 0 && <ListaVazia />}
            </Card>

            {/* Cartões: o app tem túnel, então o telefone é alcançável e não pode quebrar. */}
            <div className="space-y-2 md:hidden">
              {pagina_.itens.map((tenant) => (
                <Card key={tenant.id} className="flex items-start gap-3">
                  <Avatar nome={tenant.nome} />
                  <div className="min-w-0">
                    <Link to={`/estabelecimentos/${tenant.id}`} className="font-medium text-gray-900">
                      {tenant.nome}
                    </Link>
                    <p className="text-xs text-gray-400">/{tenant.slug}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <SeloStatusTenant status={tenant.status} />
                      {tenant.assinatura ? (
                        <SeloAssinatura estado={tenant.assinatura.estado} />
                      ) : (
                        <SeloSemAssinatura />
                      )}
                    </div>
                  </div>
                </Card>
              ))}
              {pagina_.itens.length === 0 && <ListaVazia />}
            </div>

            <Paginacao
              pagina={pagina_.pagina}
              porPagina={pagina_.porPagina}
              total={pagina_.total}
              aoMudar={setPagina}
              rotulo="estabelecimentos"
            />
          </>
        )
      )}
    </div>
  );
}

function ListaVazia() {
  return (
    <div className="px-4 py-10 text-center text-sm text-gray-500">
      <p className="font-medium text-gray-800">Nenhum estabelecimento encontrado</p>
      <p>Confira a busca ou troque o filtro de status.</p>
    </div>
  );
}
