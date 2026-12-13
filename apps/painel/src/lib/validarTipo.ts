import {
  MAX_ACRESCIMO_MIN,
  MAX_OPCOES_POR_TIPO,
  MAX_VALOR_CENTAVOS,
  type ModoObservacao,
  type Tipo,
  type TipoInputEntrada
} from "@aurea/contracts";
import type { Mudanca } from "../components/ConfirmarAlteracoesModal";
import { moedaBRL } from "./horario";

/**
 * Tipos que complementam o serviço (0025) — a lógica da tela, sem React.
 *
 * O servidor é a barreira (`TipoInput`), mas responde "Dados inválidos." sem dizer o campo. Explicar
 * em linguagem leiga é trabalho daqui, com os MESMOS limites do contrato.
 */

/** Uma opção como o formulário a edita (acréscimo em reais, como o lojista digita). */
export interface OpcaoForm {
  /** Presente = opção já gravada (a api atualiza); ausente = nova. */
  id?: string;
  nome: string;
  acrescimoReais: number;
  acrescimoMin: number;
  /** Se quem escolhe a opção escreve uma observação (0025, C12). */
  observacao: ModoObservacao;
}

export interface TipoForm {
  nome: string;
  multipla: boolean;
  opcoes: OpcaoForm[];
}

export const TIPO_VAZIO: TipoForm = {
  nome: "",
  multipla: false,
  opcoes: [{ nome: "", acrescimoReais: 0, acrescimoMin: 0, observacao: "desligada" }]
};

/** Uma opção nova, em branco. */
export const OPCAO_VAZIA: OpcaoForm = {
  nome: "",
  acrescimoReais: 0,
  acrescimoMin: 0,
  observacao: "desligada"
};

/** Rótulo leigo do modo de observação. */
export const ROTULO_OBSERVACAO: Record<ModoObservacao, string> = {
  desligada: "Sem observação",
  opcional: "Observação opcional",
  obrigatoria: "Observação obrigatória"
};

const MAX_ACRESCIMO_REAIS = MAX_VALOR_CENTAVOS / 100;
const NOME_MAX = 60;

/** O formulário a partir de um tipo gravado. */
export function formDoTipo(t: Tipo): TipoForm {
  return {
    nome: t.nome,
    multipla: t.multipla,
    opcoes: t.opcoes.map((o) => ({
      id: o.id,
      nome: o.nome,
      acrescimoReais: o.acrescimoCentavos / 100,
      acrescimoMin: o.acrescimoMin,
      // A-1: o modo gravado volta para o formulário — senão salvar (até para renomear) desligaria.
      observacao: o.observacao ?? "desligada"
    }))
  };
}

/** A entrada da api a partir do formulário (nomes aparados, reais → centavos). */
export function paraTipoInput(f: TipoForm): TipoInputEntrada {
  return {
    nome: f.nome.trim(),
    multipla: f.multipla,
    opcoes: f.opcoes.map((o) => ({
      ...(o.id ? { id: o.id } : {}),
      nome: o.nome.trim(),
      acrescimoCentavos: Math.round(o.acrescimoReais * 100),
      acrescimoMin: o.acrescimoMin,
      observacao: o.observacao
    }))
  };
}

/** Texto leigo do PRIMEIRO problema do formulário, ou `null` se está tudo certo. */
export function erroDoTipo(f: TipoForm): string | null {
  const nome = f.nome.trim();
  if (!nome) return "Dê um nome ao tipo, por exemplo \"Cor\".";
  if (nome.length > NOME_MAX) return `O nome do tipo pode ter no máximo ${NOME_MAX} letras.`;
  if (f.opcoes.length === 0) return "Cadastre ao menos uma opção.";
  if (f.opcoes.length > MAX_OPCOES_POR_TIPO) {
    return `Um tipo tem no máximo ${MAX_OPCOES_POR_TIPO} opções.`;
  }
  const vistos = new Set<string>();
  for (const [i, o] of f.opcoes.entries()) {
    const n = o.nome.trim();
    const qual = `a ${i + 1}ª opção`;
    if (!n) return `Dê um nome para ${qual}.`;
    if (n.length > NOME_MAX) return `O nome de ${qual} pode ter no máximo ${NOME_MAX} letras.`;
    const chave = n.toLocaleLowerCase("pt-BR");
    if (vistos.has(chave)) return `Há duas opções chamadas "${n}".`;
    vistos.add(chave);
    const r = o.acrescimoReais;
    if (!Number.isFinite(r) || r < 0 || r > MAX_ACRESCIMO_REAIS) {
      return `O acréscimo de valor de "${n}" vai de R$ 0,00 a R$ ${MAX_ACRESCIMO_REAIS.toLocaleString("pt-BR")},00.`;
    }
    if (Math.abs(r * 100 - Math.round(r * 100)) > 1e-6) {
      return `O acréscimo de valor de "${n}" aceita no máximo duas casas decimais.`;
    }
    const m = o.acrescimoMin;
    if (!Number.isInteger(m) || m < 0 || m > MAX_ACRESCIMO_MIN) {
      return `O acréscimo de tempo de "${n}" vai de 0 a ${MAX_ACRESCIMO_MIN} minutos.`;
    }
  }
  return null;
}

/** "+ R$ 40,00 · + 30 min", só com o que houver; vazio quando não soma nada. */
export function descreverAcrescimo(o: { acrescimoCentavos: number; acrescimoMin: number }): string {
  const partes: string[] = [];
  if (o.acrescimoCentavos > 0) partes.push(`+ ${moedaBRL(o.acrescimoCentavos)}`);
  if (o.acrescimoMin > 0) partes.push(`+ ${o.acrescimoMin} min`);
  return partes.join(" · ");
}

const formaTxt = (multipla: boolean) => (multipla ? "Várias opções" : "Uma opção");
const acrescimoTxt = (centavos: number, min: number) =>
  descreverAcrescimo({ acrescimoCentavos: centavos, acrescimoMin: min }) || "sem acréscimo";

/**
 * O que muda entre o tipo gravado e o formulário, no formato plano do `ConfirmarAlteracoesModal`.
 * Opção casada por `id`: renomear é uma mudança só, não "removida + adicionada".
 */
export function diffTipo(base: Tipo, f: TipoForm): Mudanca[] {
  const out: Mudanca[] = [];
  const nome = f.nome.trim();
  if (nome !== base.nome) out.push({ rotulo: "Nome", de: base.nome, para: nome });
  if (f.multipla !== base.multipla) {
    out.push({ rotulo: "Escolha", de: formaTxt(base.multipla), para: formaTxt(f.multipla) });
  }

  const porId = new Map(base.opcoes.map((o) => [o.id, o]));
  const mantidas = new Set<string>();
  for (const o of f.opcoes) {
    const n = o.nome.trim();
    const centavos = Math.round(o.acrescimoReais * 100);
    const antes = o.id ? porId.get(o.id) : undefined;
    if (!antes) {
      out.push({ rotulo: `Opção ${n}`, de: "—", para: `adicionada (${acrescimoTxt(centavos, o.acrescimoMin)})` });
      continue;
    }
    mantidas.add(antes.id);
    if (n !== antes.nome) out.push({ rotulo: "Opção", de: antes.nome, para: n });
    const modoAntes = antes.observacao ?? "desligada";
    if (o.observacao !== modoAntes) {
      out.push({
        rotulo: `Observação de ${n}`,
        de: ROTULO_OBSERVACAO[modoAntes],
        para: ROTULO_OBSERVACAO[o.observacao]
      });
    }
    const de = acrescimoTxt(antes.acrescimoCentavos, antes.acrescimoMin);
    const para = acrescimoTxt(centavos, o.acrescimoMin);
    if (de !== para) out.push({ rotulo: `Acréscimo de ${n}`, de, para });
  }
  for (const o of base.opcoes) {
    if (!mantidas.has(o.id)) out.push({ rotulo: `Opção ${o.nome}`, de: "existe", para: "removida" });
  }

  // Só a ordem mudou: vale mostrar, senão o "Salvar" parece não fazer nada.
  if (!out.length) {
    const ordemBase = base.opcoes.map((o) => o.id).join(",");
    const ordemNova = f.opcoes.map((o) => o.id ?? "").join(",");
    if (ordemBase !== ordemNova) {
      out.push({
        rotulo: "Ordem das opções",
        de: base.opcoes.map((o) => o.nome).join(", "),
        para: f.opcoes.map((o) => o.nome.trim()).join(", ")
      });
    }
  }
  return out;
}
