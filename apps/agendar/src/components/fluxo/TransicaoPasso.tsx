import { useEffect, useRef, useState, type ReactNode } from "react";
import { prefereMenosMovimento, type Direcao } from "../../lib/fluxo";

/** Quanto dura a saída da tela velha (ms) — o mesmo `sai-*` do preset. */
const SAIDA_MS = 140;

/**
 * Troca de passo com direção (core/0047): a tela velha sai (140 ms, acelerando) e a nova entra (240 ms,
 * desacelerando) — da direita ao avançar, da esquerda ao voltar. UM movimento por troca: as listas dentro do passo não
 * animam por conta própria (dois movimentos cruzados trepidavam).
 *
 * ⚠️ Regras que já custaram caro:
 * - a tela que sai é renderizada no MESMO contêiner (mesma `key`) em que estava: trocar de contêiner remontava o
 *   conteúdo velho e ele piscava antes de sair;
 * - a tela que sai fica `inert` e sem ponteiro: um segundo toque no "Finalizar" velho não pode valer;
 * - a classe de entrada sai no `animationend` e a animação é `backwards` (preset): nenhum `transform` sobra no
 *   contêiner, senão ele vira bloco de contenção dos filhos `fixed` (o seletor de país em tela cheia). Pelo mesmo
 *   motivo a barra do carrinho e as folhas ficam FORA deste componente (`fluxo.gate.spec.ts`).
 */
export function TransicaoPasso({
  chave,
  direcao,
  children
}: {
  chave: string;
  direcao: Direcao;
  children: ReactNode;
}) {
  const [mostrada, setMostrada] = useState(chave);
  const [saindo, setSaindo] = useState(false);
  const [entrando, setEntrando] = useState(false);
  // O último conteúdo da tela que está sendo mostrada: é ele que sai quando a chave muda.
  const ultimo = useRef<ReactNode>(children);
  const trocando = chave !== mostrada;
  if (!trocando) ultimo.current = children;

  useEffect(() => {
    if (chave === mostrada) return;
    const pular = prefereMenosMovimento();
    setSaindo(!pular);
    const id = window.setTimeout(
      () => {
        window.scrollTo({ top: 0 });
        setSaindo(false);
        setMostrada(chave);
        setEntrando(!pular);
      },
      pular ? 0 : SAIDA_MS
    );
    return () => window.clearTimeout(id);
  }, [chave, mostrada]);

  const animacao = trocando
    ? saindo
      ? direcao === 1
        ? "animate-sai-frente"
        : "animate-sai-tras"
      : ""
    : entrando
      ? direcao === 1
        ? "animate-entra-frente"
        : "animate-entra-tras"
      : "";

  return (
    <div
      key={mostrada}
      // `inert` não está no tipo do React 18: atributo cru (string vazia = ligado).
      {...(trocando ? { inert: "", "aria-hidden": true } : {})}
      className={`flex flex-col gap-4 ${trocando ? "pointer-events-none" : ""} ${animacao}`}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && !trocando) setEntrando(false);
      }}
    >
      {trocando ? ultimo.current : children}
    </div>
  );
}
