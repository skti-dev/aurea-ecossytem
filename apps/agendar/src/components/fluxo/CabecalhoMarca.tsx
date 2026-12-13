import type { ReactNode } from "react";
import { CARTAO } from "./estilo";

/**
 * O cabeçalho do fluxo (extraído do `AgendarPage` na core/0048): logo, o olho ("Agende seu horário"), o nome, a ação
 * "Entrar" e o progresso. Só apresentação.
 *
 * - **Sem Capa** (o padrão): a marcação de antes — um cartão branco, com o bloco da sessão (`children`) no fim.
 * - **Na Capa** (`capa`): o cabeçalho sai do cartão e fica SOBRE a faixa na cor da loja (o 600). O logo vai num fundo
 *   branco; olho e nome na cor de texto calculada para o 600 (`text-sobre-primaria-600`, AA para qualquer cor). O
 *   bloco da sessão NÃO vem aqui — o consumidor o põe num cartão próprio abaixo da faixa (ele não caberia nos 196 px).
 *
 * As classes de cada modo são escolhidas inteiras, nunca acrescentadas por cima umas das outras (a cor que venceria
 * dependeria da ordem do CSS). O "Entrar" e o progresso chegam prontos do consumidor, já na variante certa.
 */
export function CabecalhoMarca({
  capa,
  logoUrl,
  nome,
  olho,
  entrar,
  progresso,
  children
}: {
  capa: boolean;
  logoUrl: string | null | undefined;
  /** O nome do estabelecimento (vazio enquanto não chegou). */
  nome: string;
  /** O texto de agendar do estabelecimento ("Agende seu horário"). Vira o título quando não há nome. */
  olho: string;
  entrar?: ReactNode;
  progresso: ReactNode;
  /** O bloco da sessão — só no cabeçalho em cartão. */
  children?: ReactNode;
}) {
  if (capa) {
    return (
      <header data-cabecalho="capa" className="flex flex-col gap-4 px-1 pb-1 pt-1">
        <div className="flex items-center gap-3">
          {logoUrl && (
            <img
              src={logoUrl}
              alt={nome || ""}
              className="h-12 w-12 shrink-0 rounded-forma-md bg-white object-contain p-1 shadow-sm"
            />
          )}
          <div className="min-w-0 flex-1">
            {nome && (
              <p className="text-[11px] font-semibold uppercase tracking-wider text-sobre-primaria-600">{olho}</p>
            )}
            <h1 className="truncate font-titulo text-xl font-bold leading-tight text-sobre-primaria-600">
              {nome || olho}
            </h1>
          </div>
          {entrar}
        </div>
        {progresso}
      </header>
    );
  }
  return (
    <header data-cabecalho="cartao" className={`${CARTAO} flex flex-col gap-4`}>
      <div className="flex items-center gap-3">
        {logoUrl && (
          <img
            src={logoUrl}
            alt={nome || ""}
            className="h-12 w-12 shrink-0 rounded-forma-md object-contain"
          />
        )}
        <div className="min-w-0 flex-1">
          {nome && (
            <p className="text-[11px] font-semibold uppercase tracking-wider text-primaria-600">{olho}</p>
          )}
          <h1 className="truncate font-titulo text-xl font-bold leading-tight text-gray-900">{nome || olho}</h1>
        </div>
        {entrar}
      </div>
      {progresso}
      {children}
    </header>
  );
}
