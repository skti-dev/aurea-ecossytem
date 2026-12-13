import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "./cn.js";
import { travarScroll } from "./scroll-lock.js";
import {
  filtrarOpcoes,
  proximoIndice,
  type OpcaoCombobox
} from "./combobox-nav.js";

/** Geometria do painel. Quem decide é o **consumidor**, não o tamanho da tela. */
export type VarianteCombobox = "ancorado" | "telaCheia";

/**
 * Select digitável: filtra por digitação, navega por teclado e anuncia direito ao leitor de tela.
 * Nasceu da extração do `FusoSelect` do painel (spec **core/0012**), com as lacunas dele fechadas —
 * setas, `aria-activedescendant`, `role="listbox"`, clique-fora de verdade e estado vazio.
 *
 * Controlado e presentacional: **sem rede, sem fuso, sem tenant**. As opções chegam prontas e os
 * textos de estado vêm do consumidor (PT-BR mora no app).
 *
 * ## A geometria é escolhida por quem consome
 *
 * `variante="ancorado"` (default) é sempre um popover sob o gatilho — é o que a superfície de
 * plataforma (`apps/admin`, desktop-first) precisa.
 *
 * `variante="telaCheia"` é para app mobile-first: **abaixo de `sm:`** o painel toma a tela, com a
 * busca **no topo** — a única geometria que sobrevive ao teclado virtual no iOS, onde o viewport
 * não encolhe e uma folha colada na base fica *debaixo* do teclado. **A partir de `sm:` ele volta
 * a ser o popover ancorado**, porque num monitor tomar a tela para escolher um item seria
 * despropositado. É uma árvore só: a diferença é classe Tailwind, não ramo de render.
 *
 * ⚠️ **Não é suportado dentro de um `BottomSheet`.** O sheet tem `transform` (que cria containing
 * block e quebra o `fixed`) e `overflow-y-auto` (que clipa o `absolute`). Resolver exigiria portal.
 */
export function Combobox({
  opcoes,
  selecionado,
  onSelecionar,
  id,
  className,
  placeholder = "Selecione…",
  desabilitado = false,
  carregando = false,
  variante = "ancorado",
  rotuloAcessivel,
  textoVazio,
  textoSemResultado,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedby
}: {
  opcoes: OpcaoCombobox[];
  selecionado: string | null;
  onSelecionar: (chave: string) => void;
  /**
   * 🔴 Pousa no **gatilho**, nunca no campo de busca — o campo só existe com o painel aberto, e um
   * `<label htmlFor>` apontando para ele ficaria órfão. `<button>` é elemento rotulável.
   */
  id?: string;
  /** Classe do gatilho. É o que mantém cada tela idêntica ao `<select>` que ela substituiu. */
  className?: string;
  placeholder?: string;
  desabilitado?: boolean;
  /** Separa "lista vazia" de "resposta ainda não chegou" — sem isto o `textoVazio` mente. */
  carregando?: boolean;
  variante?: VarianteCombobox;
  /** Vira `aria-label` do gatilho. Use quando não houver `<label>` ligado por `htmlFor`. */
  rotuloAcessivel?: string;
  /** Não há opção nenhuma. */
  textoVazio: string;
  /** Há opções, o filtro não achou. Não pode ser o mesmo texto do `textoVazio`. */
  textoSemResultado: string;
  /**
   * Erro do campo (core/0042, #68): o `Campo` do painel passa os dois, e eles pousam no **gatilho** — o mesmo elemento
   * que recebe o `id` e o `<label htmlFor>`.
   */
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState("");
  const [ativo, setAtivo] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const gatilhoRef = useRef<HTMLButtonElement>(null);
  const buscaRef = useRef<HTMLInputElement>(null);

  const reactId = useId();
  const idGatilho = id ?? `combobox-${reactId}`;
  const idLista = `${idGatilho}-lista`;
  const idOpcao = (i: number) => `${idGatilho}-opcao-${i}`;

  const filtrados = useMemo(() => filtrarOpcoes(opcoes, busca), [opcoes, busca]);
  const opcaoSelecionada = opcoes.find((o) => o.chave === selecionado);
  // O gatilho prefere o rótulo curto quando a opção oferece um.
  const rotuloSelecionado =
    opcaoSelecionada?.rotuloCurto ?? opcaoSelecionada?.rotulo ?? "";

  // O índice ativo volta ao topo quando o filtro muda OU quando a lista de opções troca de
  // identidade — um refetch chegando por baixo do painel aberto deixaria o índice apontando para
  // uma opção que já não está ali.
  // ⚠️ As deps são `busca` e `opcoes` de propósito, e não `filtrados`: são elas as duas ENTRADAS
  // que devem reposicionar o cursor. `filtrados` é derivado, e listá-lo seria o mesmo efeito por
  // um caminho mais frouxo. Não há `eslint-plugin-react-hooks` neste pacote para opinar.
  useEffect(() => {
    setAtivo(filtrados.length ? 0 : -1);
  }, [busca, opcoes]);

  // Trava o scroll do fundo SÓ quando o painel está de fato ocupando a tela.
  //
  // ⚠️ Aqui é o único ponto em que uma classe `sm:` não resolve, e por isso é o único
  // `matchMedia` do pacote: a geometria é CSS, mas a trava é efeito colateral em JS e precisa
  // saber qual das duas está valendo. `639px` é o limite inferior do `sm:` do Tailwind.
  //
  // No popover ancorado não há o que travar: um elemento `absolute` acompanha o próprio
  // container quando a página rola. Travar ali só cobraria o deslocamento da barra de rolagem
  // (o `scroll-lock` não a compensa, e nem tem como) — o defeito que o CLAUDE.md do admin
  // nomeia. Um combobox não é modal.
  useEffect(() => {
    if (!aberto || variante !== "telaCheia") return;
    if (!window.matchMedia("(max-width: 639px)").matches) return;
    return travarScroll(document.body);
  }, [aberto, variante]);

  // Clique fora de verdade — não `blur` com timeout, que é uma corrida contra o clique.
  useEffect(() => {
    if (!aberto) return;
    const aoApontar = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) fechar(false);
    };
    document.addEventListener("pointerdown", aoApontar);
    return () => document.removeEventListener("pointerdown", aoApontar);
  }, [aberto]);

  // Foco: ao abrir vai para a busca; ao fechar volta ao gatilho. Nada disso vem de graça — este é
  // o primeiro componente do pacote com gestão de foco.
  useEffect(() => {
    if (aberto) buscaRef.current?.focus();
  }, [aberto]);

  function abrir() {
    if (desabilitado) return;
    setBusca("");
    setAberto(true);
  }

  function fechar(devolverFoco = true) {
    setAberto(false);
    setBusca("");
    if (devolverFoco) gatilhoRef.current?.focus();
  }

  function escolher(chave: string) {
    onSelecionar(chave);
    fechar();
  }

  function aoTeclar(e: React.KeyboardEvent) {
    if (!aberto) return;

    if (e.key === "Escape") {
      // 🔴 `stopPropagation` só com a lista ABERTA: o ESC de um diálogo que nos contenha é um
      // listener global no document, e engolir o dele com a lista fechada tiraria do usuário a
      // única saída de teclado do diálogo.
      e.stopPropagation();
      e.preventDefault();
      fechar();
      return;
    }

    if (e.key === "Enter") {
      // 🔴 INCONDICIONAL enquanto aberto — inclusive sem resultado. A busca é um campo de texto
      // dentro de um `<form>` nos consumidores reais, e sem isto o Enter dispara submissão
      // implícita (é o bug que o `FusoSelect` tinha, prevenindo só quando havia resultado).
      e.preventDefault();
      const opcao = filtrados[ativo];
      if (opcao) escolher(opcao.chave);
      return;
    }

    if (e.key === "Tab") {
      // Fecha e mantém o que já estava selecionado — deliberadamente diferente do Enter.
      fechar(false);
      return;
    }

    const proximo = proximoIndice(ativo, filtrados.length, e.key);
    if (proximo !== ativo) {
      e.preventDefault();
      setAtivo(proximo);
    }
  }

  const telaCheia = variante === "telaCheia";

  /** Geometria base: o popover ancorado sob o gatilho. `telaCheia` a sobrepõe abaixo de `sm:`. */
  const ANCORADO =
    "absolute z-30 mt-1 w-full rounded-md border border-gray-200 shadow-lg";

  return (
    <div ref={containerRef} className="relative" onKeyDown={aoTeclar}>
      <button
        // 🔴 `type="button"`: sem o atributo a spec HTML manda `submit`, e o gatilho vive dentro
        // de formulários reais (config do painel, dados do agendar) — um clique para abrir a
        // lista submeteria o form.
        type="button"
        ref={gatilhoRef}
        id={idGatilho}
        disabled={desabilitado}
        aria-label={rotuloAcessivel}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedby}
        aria-haspopup="listbox"
        aria-expanded={aberto}
        aria-controls={aberto ? idLista : undefined}
        onClick={() => (aberto ? fechar() : abrir())}
        className={cn(
          "flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primaria-400",
          className
        )}
      >
        <span className={cn("truncate", !rotuloSelecionado && "text-gray-400")}>
          {rotuloSelecionado || placeholder}
        </span>
        <span aria-hidden="true" className="shrink-0 text-gray-400">
          ▾
        </span>
      </button>

      {aberto && (
        <>
          {telaCheia && (
            // Fundo escuro só enquanto o painel ocupa a tela; some a partir de `sm:`.
            <div
              aria-hidden="true"
              className="fixed inset-0 z-50 bg-black/40 sm:hidden"
              onClick={() => fechar()}
            />
          )}

          <div
            className={cn(
              "flex flex-col overflow-hidden bg-white",
              // `w-full` não é estilo: a casca do painel é `overflow-x-hidden` (e o comentário
              // de lá diz que existe para recortar elemento fora de fluxo), então um popover
              // que exceda a caixa do gatilho seria recortado em silêncio.
              ANCORADO,
              telaCheia &&
                // Tela cheia SÓ no telefone, e ancorado a partir de `sm:` — uma árvore só, a
                // diferença é classe. `z-50` fica ACIMA da barra de abas do painel (`z-40`,
                // que também é `sm:hidden`): herdar o `z-30` do FusoSelect deixaria o painel
                // por baixo dela.
                "fixed inset-0 z-50 mt-0 w-auto rounded-none border-0 shadow-none sm:absolute sm:inset-auto sm:z-30 sm:mt-1 sm:w-full sm:rounded-md sm:border sm:border-gray-200 sm:shadow-lg"
            )}
          >
            <div className={cn("shrink-0 p-2", telaCheia && "border-b sm:border-b-0")}>
              <input
                ref={buscaRef}
                type="text"
                role="combobox"
                aria-expanded={true}
                aria-controls={idLista}
                aria-autocomplete="list"
                aria-activedescendant={ativo >= 0 ? idOpcao(ativo) : undefined}
                aria-label={rotuloAcessivel ?? placeholder}
                value={busca}
                placeholder="Digite para filtrar…"
                onChange={(e) => setBusca(e.target.value)}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-primaria-500 focus:outline-none focus:ring-1 focus:ring-primaria-400"
              />
            </div>

            <ul
              id={idLista}
              role="listbox"
              aria-label={rotuloAcessivel}
              className={cn(
                "min-h-0 overflow-y-auto py-1",
                telaCheia ? "flex-1 sm:max-h-64 sm:flex-none" : "max-h-64"
              )}
            >
              {carregando ? (
                <li className="px-3 py-2 text-sm text-gray-500">Carregando…</li>
              ) : opcoes.length === 0 ? (
                <li className="px-3 py-2 text-sm text-gray-500">{textoVazio}</li>
              ) : filtrados.length === 0 ? (
                <li className="px-3 py-2 text-sm text-gray-500">
                  {textoSemResultado}
                </li>
              ) : (
                filtrados.map((o, i) => (
                  <li key={o.chave} role="none">
                    <button
                      type="button"
                      id={idOpcao(i)}
                      role="option"
                      aria-selected={o.chave === selecionado}
                      tabIndex={-1}
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => escolher(o.chave)}
                      onMouseMove={() => setAtivo(i)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm",
                        i === ativo && "bg-primaria-50",
                        o.chave === selecionado
                          ? "font-medium text-primaria-600"
                          : "text-gray-700"
                      )}
                    >
                      <span className="truncate">{o.rotulo}</span>
                      {o.detalhe && (
                        <span className="shrink-0 text-xs text-gray-400">
                          {o.detalhe}
                        </span>
                      )}
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

export type { OpcaoCombobox };
