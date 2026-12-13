import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronRight, Search } from "lucide-react";
import { Button, Esqueleto, formatarTelefone } from "@aurea/ui";
import { MAX_BUSCA_CLIENTES, type ClienteResumo } from "@aurea/contracts";
import { Card, TituloSecao, inputClass } from "../../components/campos";
import { ClienteDetalheSheet } from "../../components/ClienteDetalheSheet";
import { useClientes, useExportarClientes } from "../../hooks/useClientes";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import { mensagemErro } from "../../lib/erros";
import { buscaEfetiva, pilulasCliente, resumoCliente, textoTotalClientes } from "../../lib/clientes";
import { iniciaisDe } from "../../lib/iniciais";
import { baixarArquivo, csvComBom, nomeArquivoExportacao } from "../../lib/exportarArquivo";
import { nomeDoCliente } from "../../lib/nomeCliente";

/**
 * Área de clientes (agendamento/0042, 1ª fatia do #155): os clientes do estabelecimento, de quem tem reserva mais
 * perto de hoje para quem tem mais longe, 20 por página. Toda a equipe vê (P2). Tocar abre o detalhe num sheet,
 * sem mudar a rota (D2).
 *
 * Busca (agendamento/0043): por nome, e-mail ou telefone, com 300 ms de espera depois da digitação. O termo fica só no
 * estado da tela (nunca na URL — D4). Desde a 0047, também pelo texto das anotações.
 *
 * 0047: cada linha mostra quantas anotações o cliente tem; o DONO tem "Exportar lista" (CSV para a planilha — o
 * servidor decide, com 403 para os outros; aqui a tela só não oferece o botão).
 */
export function ClientesPage() {
  const [pagina, setPagina] = useState(1);
  const [texto, setTexto] = useState("");
  const [busca, setBusca] = useState<string | null>(null);
  // Espera a digitação parar. O termo efetivo e a página 1 mudam JUNTOS (um render, uma consulta) e só quando o termo
  // efetivo muda: "ana" → "ana " não reinicia nem refaz a consulta (A11 da crítica).
  useEffect(() => {
    const efetiva = buscaEfetiva(texto);
    if (efetiva === busca) return;
    const t = setTimeout(() => {
      setBusca(efetiva);
      setPagina(1);
    }, 300);
    return () => clearTimeout(t);
  }, [texto, busca]);

  const { data, isLoading, isError, error, isFetching, isPlaceholderData } = useClientes(pagina, busca);
  // Sem placeholder: o vazio é sempre DESTA consulta (A3).
  const vazio = data && !isPlaceholderData && data.total === 0;
  // core/0048 (C15): a cascata só na PRIMEIRA lista que chega (a mesma referência de dados enquanto ela não muda);
  // outra página ou outra busca só esmaece a lista atual.
  const primeiraLista = useRef<typeof data>(undefined);
  if (!primeiraLista.current && data && data.itens.length > 0) primeiraLista.current = data;
  const cascata = data !== undefined && data === primeiraLista.current;
  const [selecionado, setSelecionado] = useState<ClienteResumo | null>(null);
  const [aberto, setAberto] = useState(false);
  const { user } = useAuth();
  const dono = user?.role === "owner";
  const exportar = useExportarClientes();
  const toast = useToast();

  async function aoExportar() {
    try {
      const csv = await exportar.mutateAsync();
      baixarArquivo(csvComBom(csv), nomeArquivoExportacao());
      toast.sucesso("Lista exportada.");
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  return (
    <section>
      <div className="flex items-start justify-between gap-2">
        <TituloSecao>Clientes</TituloSecao>
        {dono && (
          <Button variant="outline" size="sm" disabled={exportar.isPending} onClick={() => void aoExportar()}>
            {exportar.isPending ? "Exportando…" : "Exportar lista"}
          </Button>
        )}
      </div>
      <p className="-mt-2 mb-3 text-sm text-gray-600">
        Quem já reservou com você, com as próximas reservas, as realizadas e as canceladas.
        {data && data.total > 0 && <> {textoTotalClientes(data.total)}.</>}
      </p>

      <label className="relative mb-3 block">
        <span className="sr-only">Buscar por nome, e-mail, telefone ou anotação</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
        <input
          type="search"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          maxLength={MAX_BUSCA_CLIENTES}
          placeholder="Buscar por nome, e-mail, telefone ou anotação"
          className={`${inputClass} h-11 rounded-forma-sm pl-9 text-[15px]`}
          autoComplete="off"
        />
      </label>

      {/* core/0048 (C15): esqueleto com a forma das linhas na primeira carga. */}
      {isLoading && <Esqueleto linhas={5} altura={86} rotulo="Carregando clientes…" />}
      {isError && (
        <Card>
          <p className="text-sm text-red-700" role="alert">
            {mensagemErro(error)}
          </p>
        </Card>
      )}
      {/* C4: o vazio é o do estabelecimento (total zero), não o de uma página além do fim. 0043: com busca, o da busca. */}
      {vazio && (
        <Card>
          <p className="text-sm text-gray-600">
            {busca === null
              ? "Nenhum cliente ainda. Eles aparecem aqui depois da primeira reserva."
              : "Nenhum cliente encontrado para essa busca."}
          </p>
        </Card>
      )}

      {data && data.itens.length > 0 && (
        <ul className={`space-y-2 transition-opacity duration-rapida ${isFetching ? "opacity-70" : ""}`}>
          {data.itens.map((c, i) => (
            <LinhaCliente
              key={c.chave.tipo === "email" ? `e:${c.chave.email}` : `t:${c.chave.telefone}`}
              cliente={c}
              indiceCascata={cascata ? i : null}
              onAbrir={() => {
                setSelecionado(c);
                setAberto(true);
              }}
            />
          ))}
        </ul>
      )}

      {data && (pagina > 1 || data.temMais) && (
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" disabled={pagina === 1 || isFetching} onClick={() => setPagina((p) => p - 1)}>
            Anterior
          </Button>
          <Button variant="outline" disabled={!data.temMais || isFetching} onClick={() => setPagina((p) => p + 1)}>
            Próxima
          </Button>
        </div>
      )}

      {/* `selecionado` fica depois de fechar, para a animação de saída não esvaziar o sheet. */}
      <ClienteDetalheSheet
        cliente={selecionado}
        aberto={aberto}
        onFechar={() => setAberto(false)}
        // 0046: só fecha — o `selecionado` fica para a animação de saída (P-M3 da crítica); a lista já foi refeita.
        onEliminado={() => setAberto(false)}
      />
    </section>
  );
}

/**
 * Uma linha da lista (core/0048, C15): o círculo com as iniciais na cor da loja, o nome, o contato, as pílulas dos
 * contadores e a próxima reserva (ou a última visita). `indiceCascata` só vem na PRIMEIRA carga: trocar de página ou
 * buscar só esmaece a lista atual, sem cascata nova.
 */
function LinhaCliente({
  cliente,
  onAbrir,
  indiceCascata
}: {
  cliente: ClienteResumo;
  onAbrir: () => void;
  indiceCascata: number | null;
}) {
  const { quando } = resumoCliente(cliente);
  const nome = nomeDoCliente(cliente.nome) ?? "Cliente";
  return (
    <li
      className={indiceCascata !== null ? "cascata-item" : undefined}
      style={indiceCascata !== null ? ({ "--i": indiceCascata } as CSSProperties) : undefined}
    >
      <button
        type="button"
        onClick={onAbrir}
        className="flex w-full items-center gap-3 rounded-forma-lg border border-gray-200/80 bg-white p-3 text-left transition-[transform,border-color] duration-instante ease-saida hover:border-primaria-300 motion-safe:active:scale-[0.99]"
      >
        <span
          aria-hidden="true"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primaria-100 text-sm font-bold text-primaria-700"
        >
          {iniciaisDe(nome) || "?"}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-gray-900">{nome}</p>
          <p className="truncate text-xs text-gray-500">
            {cliente.email ?? "sem e-mail"} · {formatarTelefone(cliente.telefone)}
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Resumo">
            {pilulasCliente(cliente).map((p) => (
              <li
                key={p.texto}
                className={`rounded-full px-2 py-0.5 text-[11.5px] font-semibold tabular-nums ${
                  p.destaque ? "bg-primaria-50 text-primaria-700" : "bg-gray-100 text-gray-600"
                }`}
              >
                {p.texto}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-gray-500">{quando}</p>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
      </button>
    </li>
  );
}
