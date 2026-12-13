import {
  DetalhesErroItem,
  TextoObservacao,
  type Escolha,
  type ObservacaoEscolhida,
  type OpcaoTipo,
  type ServicoPublico,
  type TipoPublico
} from "@aurea/contracts";

/** O que o cliente está escrevendo em cada opção com observação ligada (0025, C13), por id. */
export type TextosObservacao = Readonly<Record<string, string>>;

/**
 * A escolha das opções de um serviço no agendar (0025) — lógica da tela, sem React.
 *
 * O servidor é a barreira: ele confere pertença, forma e obrigatório, e calcula valor e duração
 * (`resolverEscolhas` na api). Isto só guia a tela e mostra os totais ANTES do hold; depois do
 * hold, valem os números do servidor.
 *
 * Trabalha com arrays novos a cada mudança (nunca um `Set` mutado), como o resto do estado da
 * página.
 */

/** Os tipos do serviço, tolerando uma api anterior à 0025 (campo ausente). */
export function tiposDoServico(servico: Pick<ServicoPublico, "tipos"> | null | undefined): TipoPublico[] {
  return servico?.tipos ?? [];
}

/**
 * Tocar numa opção. Num tipo de "uma opção", tocar outra TROCA a escolha e tocar na mesma desmarca;
 * num tipo de "várias", alterna só ela. A ordem devolvida não importa: o servidor ordena.
 */
export function alternarOpcao(
  tipo: TipoPublico,
  selecionadas: readonly string[],
  opcaoId: string
): string[] {
  const marcada = selecionadas.includes(opcaoId);
  if (tipo.multipla) {
    return marcada
      ? selecionadas.filter((id) => id !== opcaoId)
      : [...selecionadas, opcaoId];
  }
  const doTipo = new Set(tipo.opcoes.map((o) => o.id));
  const semEsteTipo = selecionadas.filter((id) => !doTipo.has(id));
  return marcada ? semEsteTipo : [...semEsteTipo, opcaoId];
}

/** O primeiro tipo obrigatório ainda sem escolha, ou `null` se pode continuar. */
export function faltaObrigatorio(
  tipos: readonly TipoPublico[],
  selecionadas: readonly string[]
): TipoPublico | null {
  return (
    tipos.find((t) => t.obrigatorio && !t.opcoes.some((o) => selecionadas.includes(o.id))) ?? null
  );
}

/**
 * A escolha para exibir no carrinho, na MESMA ordem que o servidor congela (a do vínculo e, dentro
 * dele, a da opção) — não a ordem dos toques.
 */
export function escolhasDoItem(
  tipos: readonly TipoPublico[],
  selecionadas: readonly string[],
  textos: TextosObservacao = {}
): Escolha[] {
  const escolhas: Escolha[] = [];
  for (const t of tipos) {
    const opcoes = t.opcoes.filter((o) => selecionadas.includes(o.id));
    if (opcoes.length === 0) continue;
    escolhas.push({
      tipo: t.nome,
      opcoes: opcoes.map((o) => {
        const observacao = textoValido(o, textos);
        return {
          nome: o.nome,
          acrescimoCentavos: o.acrescimoCentavos,
          acrescimoMin: o.acrescimoMin,
          ...(observacao ? { observacao } : {})
        };
      })
    });
  }
  return escolhas;
}

/** O texto aparado e válido de uma opção com observação ligada, ou `undefined`. */
function textoValido(o: OpcaoTipo, textos: TextosObservacao): string | undefined {
  if ((o.observacao ?? "desligada") === "desligada") return undefined;
  const r = TextoObservacao.safeParse(textos[o.id] ?? "");
  return r.success ? r.data : undefined;
}

/**
 * O primeiro problema de observação das opções escolhidas, em texto leigo, ou `null` (0025, C13).
 * Usa o MESMO `TextoObservacao` do servidor (A-5): espaço em branco não conta como escrito, e um
 * caractere proibido colado aparece aqui, e não como um 400 genérico no Finalizar.
 */
export function problemaDeObservacao(
  tipos: readonly TipoPublico[],
  selecionadas: readonly string[],
  textos: TextosObservacao
): string | null {
  for (const t of tipos) {
    for (const o of t.opcoes) {
      const modo = o.observacao ?? "desligada";
      if (modo === "desligada" || !selecionadas.includes(o.id)) continue;
      const bruto = (textos[o.id] ?? "").trim();
      if (!bruto) {
        if (modo === "obrigatoria") return `Escreva a observação de ${o.nome}.`;
        continue;
      }
      const r = TextoObservacao.safeParse(bruto);
      if (!r.success) return r.error.issues[0]?.message ?? "Confira a observação.";
    }
  }
  return null;
}

/**
 * As observações que vão no hold: só das opções ESCOLHIDAS, com modo ligado e texto válido. O
 * servidor recusa observação de opção não escolhida ou desligada (`OBSERVACAO_INVALIDA`).
 */
export function observacoesDoItem(
  tipos: readonly TipoPublico[],
  selecionadas: readonly string[],
  textos: TextosObservacao
): ObservacaoEscolhida[] {
  const out: ObservacaoEscolhida[] = [];
  for (const t of tipos) {
    for (const o of t.opcoes) {
      if (!selecionadas.includes(o.id)) continue;
      const texto = textoValido(o, textos);
      if (texto) out.push({ opcaoId: o.id, texto });
    }
  }
  return out;
}

/** Valor e duração do item com os acréscimos das opções escolhidas (exibição antes do hold). */
export function totaisDoItem(
  servico: Pick<ServicoPublico, "valorCentavos" | "duracaoMin" | "tipos">,
  selecionadas: readonly string[]
): { valorCentavos: number; duracaoMin: number } {
  let valorCentavos = servico.valorCentavos;
  let duracaoMin = servico.duracaoMin;
  for (const t of tiposDoServico(servico)) {
    for (const o of t.opcoes) {
      if (!selecionadas.includes(o.id)) continue;
      valorCentavos += o.acrescimoCentavos;
      duracaoMin += o.acrescimoMin;
    }
  }
  return { valorCentavos, duracaoMin };
}

/** Códigos da api que dizem "a escolha não vale mais" — a tela manda escolher de novo (R2). */
const CODIGOS_DE_OPCAO = new Set([
  "OPCAO_INVALIDA",
  "OPCAO_UNICA",
  "OPCAO_OBRIGATORIA",
  // A-3: o lojista mudou o modo de observação no meio do caminho — também é "escolha de novo".
  "OBSERVACAO_INVALIDA",
  "OBSERVACAO_OBRIGATORIA"
]);

export function ehErroDeOpcao(codigo: string | undefined | null): boolean {
  return !!codigo && CODIGOS_DE_OPCAO.has(codigo);
}

/**
 * 0052 (#125): a posição do item que o hold recusou por opção, para o carrinho marcar qual refazer. Vem em
 * `detalhes.item` do corpo do erro; lido com `safeParse` (a resposta não é confiável como forma). `null` quando não é
 * erro de opção, quando a api não manda o campo (anterior à 0052) ou quando a posição não cabe no carrinho de agora —
 * a tela fica só com a mensagem geral.
 */
export function itemDoErroDeOpcao(erro: unknown, totalItens: number): number | null {
  const data = (erro as { response?: { data?: { code?: string; detalhes?: unknown } } })?.response?.data;
  if (!ehErroDeOpcao(data?.code)) return null;
  const r = DetalhesErroItem.safeParse(data?.detalhes);
  if (!r.success || r.data.item >= totalItens) return null;
  return r.data.item;
}

/**
 * 0052 (#125, D5): o que mudou na escolha de um item desde que a pessoa escolheu, em texto leigo. Compara o serviço COMO
 * ESTAVA (`antigo`, o que o item guardou) com o da lista recarregada (`atual`), sempre pelo id — renomear uma opção não
 * recusa o hold, então não aparece. `[]` = nenhuma diferença achada (a lista ainda não recarregou, ou a mudança é outra):
 * a tela fica no aviso geral. É só UX: o servidor segue sendo a barreira.
 */
export function mudancasNaEscolha(
  antigo: Pick<ServicoPublico, "tipos">,
  atual: Pick<ServicoPublico, "tipos"> | null | undefined,
  opcoes: readonly string[],
  observacoes: readonly ObservacaoEscolhida[]
): string[] {
  if (!atual) return ["Este serviço não está mais disponível."];

  const tiposAntigos = tiposDoServico(antigo);
  const tiposAtuais = tiposDoServico(atual);
  const opcaoAtual = new Map<string, OpcaoTipo>();
  for (const t of tiposAtuais) for (const o of t.opcoes) opcaoAtual.set(o.id, o);
  const comObservacao = new Set(observacoes.map((o) => o.opcaoId));
  const mudancas: string[] = [];

  // Opção escolhida que sumiu — com os nomes de quando foi escolhida.
  for (const id of opcoes) {
    if (opcaoAtual.has(id)) continue;
    const tipo = tiposAntigos.find((t) => t.opcoes.some((o) => o.id === id));
    const opcao = tipo?.opcoes.find((o) => o.id === id);
    mudancas.push(
      tipo && opcao
        ? `${opcao.nome} (${tipo.nome}) não está mais disponível.`
        : "Uma das opções escolhidas não está mais disponível."
    );
  }

  for (const t of tiposAtuais) {
    const escolhidas = t.opcoes.filter((o) => opcoes.includes(o.id));
    // Obrigatório NOVO sem escolha. Se já era obrigatório, a opção que sumiu (acima) já explicou.
    const eraObrigatorio = tiposAntigos.some((a) => a.id === t.id && a.obrigatorio);
    if (t.obrigatorio && escolhidas.length === 0 && !eraObrigatorio) {
      mudancas.push(`Agora é preciso escolher ${t.nome}.`);
    }
    if (!t.multipla && escolhidas.length > 1) {
      mudancas.push(`Em ${t.nome}, agora só dá para escolher uma opção.`);
    }
    for (const o of escolhidas) {
      const modo = o.observacao ?? "desligada";
      if (modo === "obrigatoria" && !comObservacao.has(o.id)) {
        mudancas.push(`Agora é preciso escrever a observação de ${o.nome}.`);
      } else if (modo === "desligada" && comObservacao.has(o.id)) {
        mudancas.push(`${o.nome} não aceita mais observação.`);
      }
    }
  }
  return mudancas;
}
