import { useState, type ReactNode } from "react";
import { Button, Esqueleto } from "@aurea/ui";
import type { AdminConta, AdminContaSaida, SenhaGeradaAdminSaida } from "@aurea/contracts";
import { Aviso, Card } from "../components/campos.js";
import { Avatar } from "../components/Avatar.js";
import { Selo } from "../components/Selos.js";
import { GestaoAdminModal } from "../components/GestaoAdminModal.js";
import { useSessaoAdmin } from "../contexts/SessaoAdminContext.js";
import { useToast } from "../contexts/ToastContext.js";
import { useAdmins, useGerirAdmin, type PedidoGestao } from "../hooks/useAdmins.js";
import { efeitoDaGestao } from "../lib/gestaoAdmin.js";
import { textoDoErro } from "../lib/textosErro.js";

const data = (d: Date) => d.toLocaleDateString("pt-BR");

type Acao =
  | { tipo: "criar" }
  | { tipo: "senha" | "desativar" | "reativar"; conta: AdminConta };

/**
 * **Administradores** — quem tem acesso à área administrativa, e a gestão das contas (core/0044, #49/#59).
 *
 * Todo super-admin pode criar, redefinir a senha, desativar e reativar qualquer outro (D1, sem hierarquia), sempre
 * confirmando com o código do próprio autenticador (D2). A própria linha não tem "Desativar" (D3) — a api também
 * recusa. Ações à direita, como no resto do produto.
 */
export function AdminsPage() {
  const { admin: eu, mostrarSenha } = useSessaoAdmin();
  const toast = useToast();
  const { data: contas, isPending, error } = useAdmins();
  const gerir = useGerirAdmin();
  const [acao, setAcao] = useState<Acao | null>(null);
  const [erroApi, setErroApi] = useState<string | null>(null);

  function abrir(a: Acao) {
    setErroApi(null);
    setAcao(a);
  }

  function fechar() {
    setAcao(null);
    setErroApi(null);
    gerir.reset();
  }

  function confirmar(pedido: PedidoGestao, alvo: AdminConta | null) {
    setErroApi(null);
    gerir.mutate(pedido, {
      onSuccess: (saida: SenhaGeradaAdminSaida | AdminContaSaida) => {
        const efeito = efeitoDaGestao(pedido.operacao, alvo?.id ?? null, eu?.id ?? null);
        // Tira a saída (com a senha) e as variáveis (com o código) do estado da mutação já.
        gerir.reset();
        setAcao(null);
        if ("senha" in saida) {
          mostrarSenha({
            senha: saida.senha,
            email: saida.admin.email,
            titulo: TITULO_SENHA[pedido.operacao],
            propria: efeito.encerrarSessao
          });
        } else {
          toast.sucesso(`${saida.admin.email} foi desativado.`);
        }
        if (efeito.invalidar) gerir.reler();
      },
      onError: (e) => setErroApi(textoDoErro(e))
    });
  }

  const textos = acao ? TEXTOS[acao.tipo] : null;
  const alvo = acao && acao.tipo !== "criar" ? acao.conta : null;
  const propria = alvo !== null && alvo.id === eu?.id;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-titulo text-2xl font-semibold tracking-tight text-gray-900">Administradores</h1>
          <p className="text-sm text-gray-500">Quem tem acesso a esta área — que vê todos os estabelecimentos.</p>
        </div>
        <Button type="button" onClick={() => abrir({ tipo: "criar" })}>
          Novo administrador
        </Button>
      </div>

      {error && <Aviso tom="erro">{textoDoErro(error)}</Aviso>}

      {isPending ? (
        <Card className="p-3">
          <Esqueleto linhas={4} altura={52} />
        </Card>
      ) : (
        contas && (
          <>
            <Card className="hidden overflow-x-auto p-0 md:block">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="px-4 py-2 font-medium">Administrador</th>
                    <th className="px-4 py-2 font-medium">Situação</th>
                    <th className="px-4 py-2 font-medium">Desde</th>
                    <th className="px-4 py-2 text-right font-medium">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {contas.map((c) => (
                    <tr key={c.id} className={c.ativo ? "" : "bg-gray-50 text-gray-500"}>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          <Avatar nome={c.nome} apagado={!c.ativo} />
                          <div className="min-w-0">
                            <p className="font-medium text-gray-900">
                              {c.nome}
                              {c.id === eu?.id && <span className="ml-2 text-xs font-normal text-gray-500">(você)</span>}
                            </p>
                            <p className="text-xs text-gray-500">{c.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2">
                        <Selos conta={c} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 tabular-nums text-gray-600">{data(c.criadoEm)}</td>
                      <td className="px-4 py-2">
                        <AcoesDaConta conta={c} eu={eu?.id} abrir={abrir} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>

            <div className="space-y-2 md:hidden">
              {contas.map((c) => (
                <Card key={c.id}>
                  <div className="flex items-center gap-3">
                    <Avatar nome={c.nome} apagado={!c.ativo} />
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900">
                        {c.nome}
                        {c.id === eu?.id && <span className="ml-2 text-xs font-normal text-gray-500">(você)</span>}
                      </p>
                      <p className="text-xs text-gray-500">{c.email}</p>
                    </div>
                  </div>
                  <div className="mt-2">
                    <Selos conta={c} />
                  </div>
                  <div className="mt-3">
                    <AcoesDaConta conta={c} eu={eu?.id} abrir={abrir} />
                  </div>
                </Card>
              ))}
            </div>
          </>
        )
      )}

      {acao && textos && (
        <GestaoAdminModal
          aberto
          criando={acao.tipo === "criar"}
          titulo={alvo ? `${textos.titulo} — ${alvo.email}` : textos.titulo}
          aviso={textos.aviso(propria, alvo)}
          textoConfirmar={textos.confirmar}
          perigo={acao.tipo === "desativar"}
          carregando={gerir.isPending}
          erroApi={erroApi}
          aoFechar={fechar}
          aoConfirmar={(entrada) => {
            if (entrada.tipo === "criar") {
              confirmar({ operacao: "criar", input: entrada.dados }, null);
            } else if (alvo && acao.tipo !== "criar") {
              confirmar({ operacao: acao.tipo, alvoId: alvo.id, input: entrada.dados }, alvo);
            }
          }}
        />
      )}
    </div>
  );
}

const TITULO_SENHA: Record<PedidoGestao["operacao"], string> = {
  criar: "Administrador criado",
  senha: "Senha redefinida",
  reativar: "Administrador reativado",
  desativar: "Administrador desativado"
};

const TEXTOS: Record<Acao["tipo"], { titulo: string; confirmar: string; aviso: (propria: boolean, alvo: AdminConta | null) => ReactNode }> = {
  criar: {
    titulo: "Novo administrador",
    confirmar: "Criar",
    aviso: () =>
      "A pessoa verá todos os estabelecimentos. A senha é gerada e aparece uma vez para você repassar; no primeiro acesso ela ativa o próprio autenticador."
  },
  senha: {
    titulo: "Redefinir senha",
    confirmar: "Redefinir",
    aviso: (propria, alvo) =>
      propria
        ? "Você vai receber uma senha nova e sua sessão será encerrada em seguida: entre de novo com ela."
        : alvo && !alvo.totpAtivado
          ? "As sessões desta conta caem. Atenção: ela ainda não ativou o autenticador — quem tiver a senha nova pode ativá-lo no lugar da pessoa. Repasse-a só a ela."
          : "As sessões abertas desta conta caem. O autenticador dela continua o mesmo."
  },
  desativar: {
    titulo: "Desativar administrador",
    confirmar: "Desativar",
    aviso: () =>
      "A pessoa perde o acesso na próxima ação. A conta e o que ela fez na trilha continuam; dá para reativar depois (com senha nova)."
  },
  reativar: {
    titulo: "Reativar administrador",
    confirmar: "Reativar",
    aviso: () =>
      "A conta volta com uma senha NOVA (a antiga não vale mais). O autenticador e os códigos de recuperação da pessoa continuam os mesmos."
  }
};

function Selos({ conta }: { conta: AdminConta }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {conta.ativo ? (
        <Selo cores="bg-green-100 text-green-800">Ativo</Selo>
      ) : (
        <Selo cores="bg-gray-200 text-gray-700">Desativado</Selo>
      )}
      {!conta.totpAtivado && (
        <Selo cores="bg-amber-100 text-amber-900" title="A conta ainda não fez o primeiro acesso: o autenticador é ativado nele.">
          Autenticador pendente
        </Selo>
      )}
      {conta.bloqueado && (
        <Selo cores="bg-red-100 text-red-800" title="Códigos errados demais. Libera sozinho em até 15 minutos.">
          Bloqueado
        </Selo>
      )}
    </div>
  );
}

function AcoesDaConta({
  conta,
  eu,
  abrir
}: {
  conta: AdminConta;
  eu: string | undefined;
  abrir: (a: Acao) => void;
}) {
  const propria = conta.id === eu;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {conta.ativo ? (
        <>
          <Button type="button" variant="outline" size="sm" onClick={() => abrir({ tipo: "senha", conta })}>
            Redefinir senha
          </Button>
          {!propria && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-red-700"
              onClick={() => abrir({ tipo: "desativar", conta })}
            >
              Desativar
            </Button>
          )}
        </>
      ) : (
        <Button type="button" variant="outline" size="sm" onClick={() => abrir({ tipo: "reativar", conta })}>
          Reativar
        </Button>
      )}
    </div>
  );
}
