import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { limparTextoExibivel, type AcaoAuditoria, type AuditoriaItem } from "@aurea/contracts";
import { SeloResultado } from "./Selos.js";
import { ROTULO_CATEGORIA } from "./MotivoModal.js";
import { agruparPorDia, horaLocal } from "../lib/visual.js";

/** Rótulos leigos das 12 ações. O enum é técnico; a tela não precisa ser. */
export const ROTULOS_ACAO: Record<AcaoAuditoria, string> = {
  "admin.criado": "Administrador criado",
  "admin.senha_redefinida": "Senha de administrador redefinida",
  "admin.desativado": "Administrador desativado",
  "admin.reativado": "Administrador reativado",
  "admin.login": "Entrada (senha)",
  "admin.login.totp": "Entrada (segundo fator)",
  "admin.login.recuperacao": "Entrada (código de recuperação)",
  "admin.totp.ativado": "Segundo fator ativado",
  "admin.bloqueado": "Conta bloqueada",
  "tenant.suspenso": "Estabelecimento suspenso",
  "tenant.reativado": "Estabelecimento reativado",
  "tenant.assinatura_ressincronizada": "Assinatura ressincronizada"
};

const dataHora = (d: Date) =>
  d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

interface Props {
  itens: AuditoriaItem[];
  /**
   * `true` quando a lista já está dentro de um estabelecimento — a coluna "estabelecimento"
   * sai, porque repetir o mesmo nome em toda linha não informa nada.
   */
  ocultarTenant?: boolean;
}

/**
 * A trilha, em tabela. Usada pela tela `/auditoria` e pela aba dentro do detalhe do tenant. Desde a core/0049,
 * agrupada por dia, com só a hora na linha (o dia inteiro fica no `title`).
 *
 * ## Como o estabelecimento é identificado (core/0043, #56)
 *
 * Pelo **nome**, que vem no próprio `AuditoriaItem` (`tenantNome`) — decisão **D1** da core/0043. A api
 * resolve os nomes da página numa consulta só, então a tela não faz requisição a mais e o log de leitura
 * não ganha linha a mais. Até a 0043 a célula era o id abreviado, porque as duas saídas de então custavam
 * caro: buscar `GET /admin/tenants/:id` por linha (N+1 de requisições **e** N linhas no log de leitura
 * cross-tenant) ou alargar a projeção sem spec. A rota de resolução em lote (`ids → nomes`) foi
 * descartada no gate: seria uma sétima leitura, uma rota nova e uma linha a mais no log por página —
 * mais superfície pelo mesmo dado, que a L1 já expõe.
 *
 * O nome é o **atual**, não o da época do evento (R4 da spec), e passa por `limparTextoExibivel`. Sem
 * nome (alvo que não existe mais), a célula cai no id abreviado; o id inteiro fica sempre no `title`.
 *
 * ## ⚠️ As linhas sem conta
 *
 * `adminId: null` é a tentativa de login com **e-mail que não existe** — a assinatura de quem
 * está sondando o login da plataforma, e o evento que mais importa numa trilha de admin. A tela
 * marca que **não há conta atrás daquele e-mail**, em vez de exibi-lo como se fosse de um
 * administrador. Sem essa marca, um atacante que tentasse `ceo@seabratech.com` apareceria na
 * trilha como se fosse o CEO.
 */
export function ListaAuditoria({ itens, ocultarTenant }: Props) {
  if (itens.length === 0) {
    return <p className="py-8 text-center text-sm text-gray-500">Nenhum registro.</p>;
  }

  // core/0049 (C16): agrupada pelo dia local do navegador. A data sai de cada linha e vira o cabeçalho do grupo.
  const grupos = agruparPorDia(itens, new Date());
  const colunas = ["Hora", "Quem", "O quê", ...(ocultarTenant ? [] : ["Estabelecimento"]), "Motivo", "Resultado", "IP"];

  return (
    // Rola de lado só abaixo de `xl`: a partir dali a tabela cabe, e sem contêiner rolando os cabeçalhos fixam (D4).
    <div className="overflow-x-auto xl:overflow-visible">
      <table className="w-full min-w-[52rem] text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-gray-500">
          <tr>
            {colunas.map((c) => (
              <th key={c} className="sticky top-0 z-20 h-9 border-b bg-white pr-3 font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        {grupos.map((grupo) => (
          <tbody key={grupo.chave + grupo.itens[0]!.id} className="divide-y">
            <tr>
              <th
                colSpan={colunas.length}
                scope="colgroup"
                className="sticky top-9 z-10 h-8 border-b bg-gray-50 px-2 text-left text-xs font-semibold text-gray-600"
              >
                {grupo.rotulo}
              </th>
            </tr>
            {grupo.itens.map((item) => (
              <tr key={item.id} className="align-top">
                <td className="whitespace-nowrap py-2 pr-3 tabular-nums text-gray-600" title={dataHora(item.criadoEm)}>
                  {horaLocal(item.criadoEm)}
                </td>
                <td className="py-2 pr-3">
                  <span className="text-gray-800">{item.adminEmail}</span>
                  {item.adminId === null && (
                    <span
                      className="ml-1.5 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900"
                      title="Nenhuma conta de administrador tem este e-mail — é uma tentativa de entrada com e-mail inexistente."
                    >
                      conta inexistente
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 text-gray-800">
                  {ROTULOS_ACAO[item.acao]}
                  {/* core/0044: a conta de admin que a ação afetou — quem agiu está em "Quem". */}
                  {item.alvoAdminEmail && <p className="text-xs text-gray-500">conta: {item.alvoAdminEmail}</p>}
                </td>
                {!ocultarTenant && (
                  <td className="py-2 pr-3">
                    {item.tenantId ? (
                      <Link
                        to={`/estabelecimentos/${item.tenantId}`}
                        className={
                          item.tenantNome
                            ? "text-primaria-600 hover:underline"
                            : "font-mono text-xs text-primaria-600 hover:underline"
                        }
                        title={item.tenantId}
                      >
                        {item.tenantNome
                          ? limparTextoExibivel(item.tenantNome)
                          : `${item.tenantId.slice(0, 8)}…`}
                      </Link>
                    ) : (
                      <span className="text-xs text-gray-400">—</span>
                    )}
                  </td>
                )}
                <td className="max-w-xs py-2 pr-3 text-gray-600">
                  <CelulaMotivo categoria={item.categoria} motivo={item.motivo} />
                </td>
                <td className="py-2 pr-3">
                  <SeloResultado resultado={item.resultado} />
                </td>
                <td className="whitespace-nowrap py-2 font-mono text-xs text-gray-500">{item.ip ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/**
 * O motivo numa linha (core/0049, C16). O botão "ver tudo" só aparece quando o texto não cabe — medido no navegador,
 * não por contagem de caracteres (crítica 4). O corte vai num `div` interno: no `td` ele deixaria de ser `table-cell`.
 */
function CelulaMotivo({
  categoria,
  motivo
}: {
  categoria: AuditoriaItem["categoria"];
  motivo: string | null;
}) {
  const texto = useRef<HTMLDivElement>(null);
  const [cabe, setCabe] = useState(true);
  const [aberto, setAberto] = useState(false);

  useLayoutEffect(() => {
    const el = texto.current;
    if (!el || aberto) return;
    const medir = () => setCabe(el.scrollWidth <= el.clientWidth);
    medir();
    const obs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(medir) : null;
    obs?.observe(el);
    return () => obs?.disconnect();
  }, [motivo, aberto]);

  return (
    <>
      {/* A categoria pública da suspensão (core/0035) — a que o dono leu no e-mail. */}
      {categoria && (
        <span className="mb-0.5 mr-1 inline-block rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-700">
          {ROTULO_CATEGORIA[categoria]}
        </span>
      )}
      <div
        ref={texto}
        title={motivo ?? undefined}
        className={aberto ? "whitespace-pre-wrap break-words" : "truncate"}
      >
        {motivo ?? "—"}
      </div>
      {motivo && (!cabe || aberto) && (
        <button
          type="button"
          aria-expanded={aberto}
          onClick={() => setAberto((a) => !a)}
          className="text-xs font-medium text-primaria-600 hover:underline"
        >
          {aberto ? "ver menos" : "ver tudo"}
        </button>
      )}
    </>
  );
}
