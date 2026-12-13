import { useEffect, useState, type ReactNode } from "react";
import { BottomSheet, Button, ProgressoPassos } from "@aurea/ui";
import { RECURSOS_DE_PLANO, type RecursoPlano } from "@aurea/contracts";
import { DEMOS_DE_RECURSO, passoAnterior, passoSeguinte } from "./registro";

/**
 * "Como funciona" de um recurso de plano (core/0053, C4): um painel com 2 a 3 passos, cada um com uma miniatura
 * desenhada e uma frase curta. No último passo entra a ação do convite (`acao`, a mesma do `RecursoTravado`).
 *
 * Fecha no "Fechar" (primeiro passo), no fundo e no Esc — o `BottomSheet` não tem X.
 *
 * ⚠️ Todo botão aqui é `type="button"`: o convite pode estar dentro de um `<form>` (Configurações, agendamento/0054)
 * e o `BottomSheet` não usa portal — sem o `type`, "Próximo" enviaria o formulário.
 */
export function ComoFunciona({
  recurso,
  aberto,
  onFechar,
  acao,
  passoInicial = 0
}: {
  recurso: RecursoPlano;
  aberto: boolean;
  onFechar: () => void;
  acao?: ReactNode;
  /** Para teste (o SSR não avança estado); na tela, sempre o primeiro. */
  passoInicial?: number;
}) {
  const passos = DEMOS_DE_RECURSO[recurso] ?? [];
  const [atual, setAtual] = useState(passoInicial);
  // Reabriu: começa do primeiro passo de novo.
  useEffect(() => {
    if (aberto) setAtual(passoInicial);
  }, [aberto, passoInicial]);

  if (passos.length === 0) return null;
  const indice = Math.min(atual, passos.length - 1);
  const passo = passos[indice]!;
  const ultimo = indice === passos.length - 1;
  const { Miniatura } = passo;

  return (
    <BottomSheet
      aberto={aberto}
      onFechar={onFechar}
      titulo={RECURSOS_DE_PLANO[recurso].nome}
      subtitulo="Como funciona"
      arrastavel
      rodape={
        <div className="flex items-center justify-between gap-2">
          {indice === 0 ? (
            <Button type="button" variant="ghost" onClick={onFechar}>
              Fechar
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setAtual(passoAnterior(indice))}>
              Voltar
            </Button>
          )}
          {ultimo ? (
            acao ?? (
              <Button type="button" onClick={onFechar}>
                Entendi
              </Button>
            )
          ) : (
            <Button type="button" onClick={() => setAtual(passoSeguinte(indice, passos.length))}>
              Próximo
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <ProgressoPassos passos={passos.map((p) => p.titulo)} atual={indice} />
        {/* `key`: a miniatura troca inteira entre passos (sem misturar estado/animação de uma na outra). */}
        <div key={passo.titulo} className="entra-tela space-y-3">
          <Miniatura />
          <p className="text-sm text-gray-700">{passo.texto}</p>
        </div>
      </div>
    </BottomSheet>
  );
}
