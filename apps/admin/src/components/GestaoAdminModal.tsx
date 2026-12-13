import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@aurea/ui";
import { CriarAdminInput, GerirAdminInput } from "@aurea/contracts";
import { Aviso, inputClass } from "./campos.js";
import { Dialogo } from "./Dialogo.js";
import { CodigoEmCaixas } from "./CodigoEmCaixas.js";
import { CODIGO_VAZIO } from "../lib/visual.js";

type Entrada =
  | { tipo: "criar"; dados: CriarAdminInput }
  | { tipo: "gerir"; dados: GerirAdminInput };

interface Props {
  aberto: boolean;
  titulo: string;
  /** O que a pessoa precisa saber ANTES de confirmar (as sessões caem, a senha muda…). */
  aviso?: ReactNode;
  textoConfirmar: string;
  perigo?: boolean;
  carregando?: boolean;
  /** Erro da api a mostrar no próprio modal (código errado se corrige aqui, sem perder o motivo digitado). */
  erroApi?: string | null;
  /** Pede nome e e-mail (criar). */
  criando?: boolean;
  aoConfirmar: (entrada: Entrada) => void;
  aoFechar: () => void;
}

/**
 * Confirmação das escritas de gestão de contas (core/0044): **motivo + código atual do autenticador** de quem age
 * (D2), e nome/e-mail no criar.
 *
 * Irmão do `MotivoModal` (mesmos motivos para não ser `useConfirm` nem `BottomSheet`), separado porque pede o código:
 * misturar os dois daria ao modal dos estabelecimentos um campo que lá não existe. A validação é a do **contrato**
 * (`CriarAdminInput`/`GerirAdminInput`), o mesmo schema da api.
 *
 * O código fica no estado só até o modal fechar; ele não vai para lugar nenhum além do corpo da requisição.
 */
export function GestaoAdminModal({
  aberto,
  titulo,
  aviso,
  textoConfirmar,
  perigo,
  carregando,
  erroApi,
  criando,
  aoConfirmar,
  aoFechar
}: Props) {
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [motivo, setMotivo] = useState("");
  const [codigo, setCodigo] = useState(CODIGO_VAZIO);
  /** Contador que devolve o foco à primeira caixa quando a api recusa o código (core/0049). */
  const [focarCodigo, setFocarCodigo] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const primeiroRef = useRef<HTMLInputElement>(null);
  const motivoRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (aberto) {
      setNome("");
      setEmail("");
      setMotivo("");
      setCodigo(CODIGO_VAZIO);
      setErro(null);
      (criando ? primeiroRef.current : motivoRef.current)?.focus();
    }
  }, [aberto, criando]);

  // Código recusado pela api: limpa só o código (um código vale uma escrita) e mantém o resto.
  useEffect(() => {
    if (erroApi) {
      setCodigo(CODIGO_VAZIO);
      setFocarCodigo((n) => n + 1);
    }
  }, [erroApi]);

  if (!aberto) return null;

  function enviar(e: FormEvent) {
    e.preventDefault();
    const base = { motivo, codigoTotp: codigo.replace(/\s/g, "") };
    const resultado = criando
      ? CriarAdminInput.safeParse({ ...base, nome, email })
      : GerirAdminInput.safeParse(base);
    if (!resultado.success) {
      const campo = resultado.error.issues[0]?.path[0];
      setErro(
        campo === "codigoTotp"
          ? "Digite os 6 dígitos do seu app autenticador."
          : campo === "motivo"
            ? "Descreva o motivo com pelo menos 3 e no máximo 500 caracteres."
            : campo === "email"
              ? "Informe um e-mail válido."
              : campo === "nome"
                ? "Informe o nome (pelo menos 2 caracteres)."
                : "Confira os campos."
      );
      return;
    }
    setErro(null);
    aoConfirmar(
      criando
        ? { tipo: "criar", dados: resultado.data as CriarAdminInput }
        : { tipo: "gerir", dados: resultado.data as GerirAdminInput }
    );
  }

  return (
    <Dialogo rotulo={titulo} aoFechar={aoFechar} fecharDesabilitado={carregando}>
      <form onSubmit={enviar} className="space-y-4" noValidate>
        <h2 className="font-titulo text-lg font-semibold text-gray-900">{titulo}</h2>

        {aviso && <Aviso tom="alerta">{aviso}</Aviso>}

        {criando && (
          <>
            <div className="space-y-1">
              <label className="text-sm font-medium text-gray-700" htmlFor="gestao-nome">
                Nome
              </label>
              <input
                id="gestao-nome"
                ref={primeiroRef}
                className={inputClass}
                maxLength={80}
                value={nome}
                onChange={(e) => setNome(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium text-gray-700" htmlFor="gestao-email">
                E-mail
              </label>
              <input
                id="gestao-email"
                type="email"
                className={inputClass}
                maxLength={160}
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </>
        )}

        <div className="space-y-1">
          <label className="text-sm font-medium text-gray-700" htmlFor="gestao-motivo">
            Motivo <span className="text-gray-400">(fica registrado na trilha)</span>
          </label>
          <textarea
            id="gestao-motivo"
            ref={motivoRef}
            rows={2}
            maxLength={500}
            className={`${inputClass} resize-none`}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          />
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium text-gray-700" htmlFor="gestao-codigo-0">
            Código do seu app autenticador
          </label>
          {/* core/0049 (C19): seis caixas. O envio tira os espaços (as posições vazias), e um código incompleto cai
              no mesmo erro "Digite os 6 dígitos" do schema. */}
          <div className="max-w-xs">
            <CodigoEmCaixas
              idBase="gestao-codigo"
              valor={codigo}
              aoMudar={setCodigo}
              desabilitado={carregando}
              focarPrimeiraEm={focarCodigo}
            />
          </div>
          <p className="text-xs text-gray-500">
            Confirma que é você. Cada código vale para uma ação; para outra, espere o próximo.
          </p>
        </div>

        {(erro ?? erroApi) && <p className="text-sm text-red-600">{erro ?? erroApi}</p>}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={aoFechar} disabled={carregando}>
            Cancelar
          </Button>
          <Button
            type="submit"
            disabled={carregando}
            className={perigo ? "bg-red-600 text-white hover:bg-red-700" : undefined}
          >
            {carregando ? "Aguarde…" : textoConfirmar}
          </Button>
        </div>
      </form>
    </Dialogo>
  );
}
