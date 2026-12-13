import { useEffect } from "react";
import { COR_PRIMARIA_PADRAO } from "@aurea/contracts";
import { varsDaRampa, VARS_RAMPA } from "@aurea/ui";
import { usePersonalizacao } from "../hooks/usePersonalizacao";

/**
 * Aplica a cor principal do estabelecimento (0008) no painel logado: deriva a rampa e
 * seta as CSS vars no root, para os componentes/classes `primaria-*` seguirem a marca do
 * tenant — incluindo as duas cores de TEXTO sobre a cor do tenant (0003). Cor no padrão aurea (ou ainda carregando) ⇒ nenhuma var
 * setada ⇒ fallback aurea. Renderize dentro da área logada (há sessão).
 */
export function TemaPainel() {
  const { data } = usePersonalizacao();
  const cor = data?.corPrimaria ?? COR_PRIMARIA_PADRAO;

  useEffect(() => {
    const root = document.documentElement;
    if (cor.toUpperCase() !== COR_PRIMARIA_PADRAO) {
      Object.entries(varsDaRampa(cor)).forEach(([nome, valor]) =>
        root.style.setProperty(nome, valor)
      );
    } else {
      VARS_RAMPA.forEach((v) => root.style.removeProperty(v));
    }
    return () => VARS_RAMPA.forEach((v) => root.style.removeProperty(v));
  }, [cor]);

  return null;
}
