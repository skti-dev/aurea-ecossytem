import { useEffect, useMemo, useState } from "react";
import type { OpcaoCombobox } from "@aurea/ui";
import { comSelecionado, opcoesFusoDaSessao, opcoesIniciais } from "../lib/fusos";

/**
 * As opções do seletor de fuso (0028): os 14 do Brasil na hora e a lista completa quando a
 * montagem em tempo ocioso terminar (uma vez por sessão — ver `lib/fusos.ts`).
 *
 * `completa` deixa a tela trocar o "Nenhum fuso encontrado." por "Carregando mais fusos…"
 * enquanto a lista não chegou: quem busca "lisbon" nesse meio-tempo não pode ler que não existe.
 *
 * ⚠️ `opcoes` é memoizado sobre `[lista, selecionado]`, e não é detalhe: a Configuração re-renderiza
 * a cada `watch`, e o `Combobox` volta o índice ativo ao topo sempre que a lista troca de identidade.
 */
export function useOpcoesFuso(selecionado: string | null | undefined): {
  opcoes: OpcaoCombobox[];
  completa: boolean;
} {
  const [quando] = useState(() => new Date());
  const [iniciais] = useState(() => opcoesIniciais(quando));
  const [lista, setLista] = useState<OpcaoCombobox[] | null>(null);

  useEffect(() => {
    let vivo = true;
    void opcoesFusoDaSessao().then((todas) => {
      if (vivo) setLista(todas);
    });
    return () => {
      vivo = false;
    };
  }, []);

  const opcoes = useMemo(
    () => comSelecionado(lista ?? iniciais, selecionado, quando),
    [lista, iniciais, selecionado, quando]
  );
  return { opcoes, completa: lista !== null };
}
