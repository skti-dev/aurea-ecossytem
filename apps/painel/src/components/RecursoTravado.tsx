import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@aurea/ui";
import {
  RECURSOS_DE_PLANO,
  type AssinaturaPainel,
  type RecursoPlano,
  type RetornoPortal
} from "@aurea/contracts";
import { Card } from "./campos";
import { SeloPlano } from "./SeloPlano";
import { ComoFunciona } from "./comoFunciona/ComoFunciona";
import { temDemo } from "./comoFunciona/registro";
import { useRecurso } from "../hooks/useRecurso";
import { useIrParaOStripe } from "../hooks/useIrParaOStripe";
import { criarPortal } from "../lib/api/assinatura";
import { acaoDoConvite } from "../lib/recursoTravado";

/**
 * O recurso de plano visto por quem não tem o plano (core/0039).
 *
 * Descer de plano guarda e pausa (D2): o texto diz que nada se perde. A ação depende da situação
 * (`acaoDoConvite`): a vitrine de planos ou o portal direto na troca de plano.
 *
 * core/0053: com demo cadastrado, ganha o botão "Como funciona" (miniaturas da função), e o último passo do demo
 * repete a ação do convite. Todo botão é `type="button"` — o convite pode estar dentro de um `<form>`.
 *
 * Não renderiza nada enquanto carrega, nem com a assinatura sem valer (vencida/encerrada): aí a
 * conversa é a do bloqueio, e a guarda de rota já leva o lojista para lá.
 */
export function RecursoTravado({
  recurso,
  retorno,
  variante = "card"
}: {
  recurso: RecursoPlano;
  retorno?: RetornoPortal;
  /**
   * agendamento/0054: `embutido` é o convite dentro de um campo de uma tela gratuita (os lembretes em Configurações):
   * sem card (nada de card dentro do card), sem repetir nome e selo (o campo já os mostra), as mesmas ações.
   */
  variante?: "card" | "embutido";
}) {
  const { carregando, moduloLiberado, nomePlanoMinimo, assinatura } = useRecurso(recurso);
  const [demoAberto, setDemoAberto] = useState(false);

  if (carregando || !assinatura || !moduloLiberado) {
    return null;
  }

  const { nome, descricao } = RECURSOS_DE_PLANO[recurso];
  const acao = (
    <AcaoDoConvite assinatura={assinatura} nomePlanoMinimo={nomePlanoMinimo} retorno={retorno} />
  );

  const demo = temDemo(recurso) && (
    <ComoFunciona recurso={recurso} aberto={demoAberto} onFechar={() => setDemoAberto(false)} acao={acao} />
  );
  const botaoDemo = temDemo(recurso) && (
    <Button type="button" variant="outline" onClick={() => setDemoAberto(true)}>
      Como funciona
    </Button>
  );

  if (variante === "embutido") {
    return (
      <div className="space-y-2">
        <p className="text-sm text-gray-600">
          {descricao} O que você configurou fica guardado e volta a valer quando você mudar de plano.
        </p>
        <div className="flex flex-wrap gap-2">
          {botaoDemo}
          {acao}
        </div>
        {demo}
      </div>
    );
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-gray-800">{nome}</h3>
        <SeloPlano nome={nomePlanoMinimo} />
      </div>
      <p className="text-sm text-gray-600">{descricao}</p>
      <p className="text-sm text-gray-600">
        Disponível no plano {nomePlanoMinimo}. O que você já criou fica guardado e volta a valer
        quando você mudar de plano.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        {botaoDemo}
        {acao}
      </div>
      {demo}
    </Card>
  );
}

/** A ação do convite: o portal direto na troca de plano, ou a vitrine de planos (`acaoDoConvite`). */
function AcaoDoConvite({
  assinatura,
  nomePlanoMinimo,
  retorno
}: {
  assinatura: AssinaturaPainel;
  nomePlanoMinimo: string;
  retorno?: RetornoPortal;
}) {
  const { indoParaOStripe, irParaOStripe } = useIrParaOStripe();
  if (acaoDoConvite(assinatura) === "trocar_plano") {
    return (
      <Button
        type="button"
        disabled={indoParaOStripe}
        onClick={() => irParaOStripe(() => criarPortal("trocar_plano", retorno))}
      >
        {indoParaOStripe ? "Abrindo…" : `Mudar para o ${nomePlanoMinimo}`}
      </Button>
    );
  }
  return (
    <Link
      to="/assinatura"
      className="inline-flex h-10 items-center rounded-forma-botao bg-primaria-500 px-4 text-sm font-medium text-sobre-primaria hover:bg-primaria-600 hover:text-sobre-primaria-600"
    >
      Ver planos
    </Link>
  );
}
