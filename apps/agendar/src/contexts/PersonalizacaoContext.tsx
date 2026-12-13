import { createContext, useContext } from "react";
import {
  COR_PRIMARIA_PADRAO,
  FORMA_PADRAO,
  ICONE_PRESET_PADRAO,
  ROTULOS_PADRAO,
  type PersonalizacaoPublica
} from "@aurea/contracts";

/** Personalização padrão (identidade aurea) — usada em loading/erro (a tela nunca quebra). */
export const PERSONALIZACAO_PADRAO: PersonalizacaoPublica = {
  corPrimaria: COR_PRIMARIA_PADRAO,
  iconePreset: ICONE_PRESET_PADRAO,
  servicoGenero: "m",
  profissionalGenero: "m",
  rotulos: { ...ROTULOS_PADRAO },
  logoUrl: null,
  iconeFundoUrl: null,
  forma: FORMA_PADRAO,
  nome: "",
  // 0049: o lado estrito (regra da 0022) enquanto a personalização não chega — o servidor é a barreira.
  permiteAtendimentoSimultaneo: false
};

const Ctx = createContext<PersonalizacaoPublica>(PERSONALIZACAO_PADRAO);

export const PersonalizacaoProvider = Ctx.Provider;

/** Rótulos/cor/nome do tenant atual (cai no padrão aurea se ainda não carregou). */
export function usePersonalizacaoTenant(): PersonalizacaoPublica {
  return useContext(Ctx);
}
