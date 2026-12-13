import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChaveCliente } from "@aurea/contracts";
import {
  buscarClientes,
  clienteDaReserva,
  consultarCliente,
  eliminarCliente,
  exportarClientes,
  juntarClientes,
  listarClientes,
  separarContato
} from "../lib/api/agendamento";
import { valorDaChave } from "../lib/anotacoesCliente";

/**
 * Área de clientes (agendamento/0042). As chaves ficam SOB `["agendamento", "reservas"]` de propósito: cancelar ou
 * reagendar na Agenda já invalida esse prefixo (`useReservas.ts`), e a lista e o detalhe se refazem juntos.
 */
const CLIENTES_KEY = ["agendamento", "reservas", "clientes"] as const;

/**
 * Lista paginada, ou a busca (0043) quando `busca` não é `null` — o termo vive só aqui e no estado da tela, nunca na
 * URL (D4). Chave primitiva. `placeholderData` só reaproveita a página anterior DA MESMA BUSCA (A3 da crítica): ao
 * trocar o termo, o resultado (ou o vazio) de outra busca não aparece como se fosse deste — a tela mostra
 * "carregando".
 */
export function useClientes(pagina: number, busca: string | null = null, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...CLIENTES_KEY, "lista", busca, pagina] as const,
    queryFn: () => (busca === null ? listarClientes(pagina) : buscarClientes(busca, pagina)),
    placeholderData: (anterior, consultaAnterior) =>
      consultaAnterior && consultaAnterior.queryKey[4] === busca ? anterior : undefined,
    // 0048 (P4 da crítica): a busca do modal de juntar só consulta com um termo efetivo.
    enabled
  });
}

/**
 * Detalhe de um cliente, com "Ver mais" (A4 da crítica): `useInfiniteQuery`, e não páginas juntadas à mão num
 * estado — um refetch (foco da janela, invalidação da Agenda) refaz todas as páginas juntas, sem duplicar nem
 * misturar uma página nova com uma velha. A chave do cliente não vai para a URL (D2): vive só aqui.
 */
export function useCliente(chave: ChaveCliente | null) {
  return useInfiniteQuery({
    queryKey: [
      ...CLIENTES_KEY,
      "detalhe",
      chave?.tipo ?? null,
      chave ? (chave.tipo === "email" ? chave.email : chave.telefone) : null
    ] as const,
    queryFn: ({ pageParam }) => consultarCliente({ chave: chave!, pagina: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (ultima, todas) => (ultima.temMais ? todas.length + 1 : undefined),
    enabled: !!chave
  });
}

/**
 * Eliminar os dados do cliente (agendamento/0046, só o dono). No sucesso (P-M3 da crítica): cancela o que estiver no ar
 * do detalhe e das anotações DAQUELE cliente e invalida a agenda + clientes (`["agendamento","reservas"]`) e as
 * anotações (o quadro da agenda) — MENOS essas duas consultas: refeitas com o detalhe ainda aberto, voltariam 404 e
 * mostrariam "Cliente não encontrado." durante a animação de saída. Ficam inativas quando o sheet fecha e nunca mais são
 * pedidas (o cliente saiu da lista). Sem `removeQueries`: só `lib/sessao.ts` esvazia o cache (`sessao.gate.spec.ts`).
 */
export function useEliminarCliente() {
  const qc = useQueryClient();
  return useMutation({
    /**
     * 0048: `contatos` são os contatos juntados que o modal mostrou (a api recusa se o grupo mudou); `chaveDaTela` é a
     * chave com que o detalhe foi aberto (pode ser a de um contato, numa lista velha — P7 da crítica): o detalhe dela
     * também fica fora da invalidação.
     */
    mutationFn: ({ chave, contatos }: { chave: ChaveCliente; contatos: ChaveCliente[]; chaveDaTela?: ChaveCliente }) =>
      eliminarCliente(chave, contatos),
    onSuccess: async (_r, { chave, chaveDaTela }) => {
      const doCliente = [chave, ...(chaveDaTela ? [chaveDaTela] : [])].flatMap((c) => [
        [...CLIENTES_KEY, "detalhe", c.tipo, valorDaChave(c)],
        ["agendamento", "anotacoes", "cliente", c.tipo, valorDaChave(c)]
      ]);
      await Promise.all(doCliente.map((queryKey) => qc.cancelQueries({ queryKey, exact: true })));
      const foraDoCliente = ({ queryKey }: { queryKey: readonly unknown[] }) =>
        !doCliente.some((k) => k.length === queryKey.length && k.every((parte, i) => parte === queryKey[i]));
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["agendamento", "reservas"], predicate: foraDoCliente }),
        qc.invalidateQueries({ queryKey: ["agendamento", "anotacoes"], predicate: foraDoCliente })
      ]);
    }
  });
}

/**
 * "Ver cliente" no detalhe da reserva (agendamento/0047, P3): pede o cabeçalho do cliente daquela reserva (a api tira a
 * chave da própria reserva). Mutação, e não consulta em cache: é um clique que abre outra tela, e o resumo que volta
 * vira o `cliente` do detalhe (que se refaz pela chave dele).
 */
export function useClienteDaReserva() {
  return useMutation({ mutationFn: (reservaId: string) => clienteDaReserva(reservaId) });
}

/** Exportar a lista (agendamento/0047, P4 — só o dono). Devolve o texto do CSV; quem chama baixa. */
export function useExportarClientes() {
  return useMutation({ mutationFn: () => exportarClientes() });
}

/**
 * 0048: depois de juntar ou separar (e também num erro — 404/409 querem dizer que a tela está velha, P10 da crítica),
 * relê a área de clientes e a agenda (`["agendamento","reservas"]`, que contém lista, busca e detalhe) e as anotações (o
 * quadro do cliente e o da reserva). O cliente aberto continua existindo: nada a excluir da invalidação.
 */
function useReleituraDosClientes() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["agendamento", "reservas"] }),
      qc.invalidateQueries({ queryKey: ["agendamento", "anotacoes"] })
    ]);
}

/** Juntar o cliente `outra` ao cliente `chave` (agendamento/0048, só o dono). */
export function useJuntarClientes() {
  const reler = useReleituraDosClientes();
  return useMutation({
    mutationFn: (input: { chave: ChaveCliente; outra: ChaveCliente }) => juntarClientes(input),
    onSettled: () => reler()
  });
}

/** Separar um contato juntado (agendamento/0048, só o dono). */
export function useSepararContato() {
  const reler = useReleituraDosClientes();
  return useMutation({
    mutationFn: (input: { chave: ChaveCliente; contato: ChaveCliente }) => separarContato(input),
    onSettled: () => reler()
  });
}
