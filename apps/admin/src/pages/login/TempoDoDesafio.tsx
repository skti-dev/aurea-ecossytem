import { useMemo } from "react";
import { AnelTempo } from "@aurea/ui";
import { prazoDoDesafio } from "../../lib/visual.js";

/**
 * Quanto falta do desafio do segundo fator (core/0049, C20). Contado de quando a resposta da senha chegou e terminando
 * 10 s antes do servidor (`prazoDoDesafio`). Só informa: quem decide se expirou é a api, e o caminho de quando expira
 * (voltar ao passo 1 com o aviso) não muda.
 *
 * ⚠️ O `recebidoEm` mora no `useState` do `LoginPage`, ao lado do `desafioToken` — nunca em storage (D1).
 */
export function TempoDoDesafio({ recebidoEm }: { recebidoEm: number }) {
  const { expiraEm, totalMs } = useMemo(() => prazoDoDesafio(recebidoEm), [recebidoEm]);
  return (
    <AnelTempo
      expiraEm={expiraEm}
      totalMs={totalMs}
      texto={(t) => (
        <>
          Este passo vale por mais <b className="tabular-nums">{t}</b>
        </>
      )}
      textoEsgotado="O tempo deste passo acabou. Entre de novo com a senha."
    />
  );
}
