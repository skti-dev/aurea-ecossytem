import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@aurea/ui";
import {
  AlterarStatusTenantInput,
  SuspenderTenantInput,
  type CategoriaSuspensao
} from "@aurea/contracts";
import { Aviso, inputClass } from "./campos.js";
import { Dialogo } from "./Dialogo.js";

interface Props {
  aberto: boolean;
  titulo: string;
  /** Texto que a pessoa precisa ler **antes** de confirmar (CR3): o efeito da ação, no Stripe e para o dono. */
  aviso?: ReactNode;
  textoConfirmar: string;
  /** Ação destrutiva ⇒ botão principal em vermelho. */
  perigo?: boolean;
  carregando?: boolean;
  /**
   * Pede também a CATEGORIA PÚBLICA (core/0035, D6) — a que vai no e-mail ao dono. Só no suspender; a
   * validação passa a ser a do `SuspenderTenantInput`, o mesmo schema da api.
   */
  pedirCategoria?: boolean;
  /**
   * A categoria NÃO vai a e-mail nenhum (core/0050, crítica 1): na repetição do suspender a api não avisa o dono, e a
   * categoria fica só na trilha. Troca a legenda e o erro do campo, que de outro modo diriam o contrário do aviso.
   */
  categoriaSoNaTrilha?: boolean;
  aoConfirmar: (entrada: { motivo: string; categoria?: CategoriaSuspensao }) => void;
  aoFechar: () => void;
}

/**
 * Rótulo DO OPERADOR para cada categoria. ⚠️ Não é a frase que o lojista lê (essa mora no e-mail, na
 * api): são públicos diferentes, e o contrato só carrega a chave (D6).
 */
export const ROTULO_CATEGORIA: Record<CategoriaSuspensao, string> = {
  a_pedido: "A pedido do lojista",
  pendencia: "Pendência na conta",
  termos: "Uso em desacordo com os termos"
};

/**
 * Confirmação com **motivo obrigatório**.
 *
 * ## Por que não é o `useConfirm` de `@aurea/ui`
 *
 * Porque ele não dá conta, e não é questão de estilo: `useConfirm` resolve `Promise<boolean>` e
 * **não tem canal de retorno nem gate de validação** (`packages/ui/src/confirm.tsx:21,46-50`).
 * Um `<textarea>` até caberia na `mensagem` (que é `ReactNode`), mas o valor digitado não teria
 * por onde voltar.
 *
 * ## Por que não é o `BottomSheet`
 *
 * Ele funciona em qualquer largura, mas este app é **desktop-first** (decisão N4) e o
 * `BottomSheet` é mobile por construção: fica colado na borda inferior com `max-w-md` (448px)
 * para caber título + aviso do Stripe + textarea + dois botões, tem **alça de arrastar**, e o
 * `travarScroll` remove a barra de rolagem — o que no desktop **desloca a página inteira** ao
 * abrir (no mobile a barra é overlay, por isso nunca apareceu).
 *
 * ⚠️ `@aurea/ui` **não** foi forkado nem alargado: a convenção da casa para ação destrutiva
 * (confirmação explícita, botão vermelho, estado de carregamento) está respeitada. O que muda é
 * o componente, porque o desta casa não servia.
 *
 * ## A validação vem do contrato
 *
 * O `motivo` é validado por `AlterarStatusTenantInput`, o **mesmo** schema que a api usa — não
 * por uma cópia do `min(3).max(500)`. Duas cópias da regra divergem na primeira mudança, e a
 * que diverge é sempre a do front.
 */
export function MotivoModal({
  aberto,
  titulo,
  aviso,
  textoConfirmar,
  perigo,
  carregando,
  pedirCategoria,
  categoriaSoNaTrilha,
  aoConfirmar,
  aoFechar
}: Props) {
  const [motivo, setMotivo] = useState("");
  const [categoria, setCategoria] = useState<CategoriaSuspensao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (aberto) {
      setMotivo("");
      setCategoria(null);
      setErro(null);
      textareaRef.current?.focus();
    }
  }, [aberto]);

  if (!aberto) return null;

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (pedirCategoria) {
      if (!categoria) {
        setErro(categoriaSoNaTrilha ? "Escolha a categoria." : "Escolha a categoria que o dono vai ler no e-mail.");
        return;
      }
      const resultado = SuspenderTenantInput.safeParse({ motivo, categoria });
      if (!resultado.success) {
        setErro(
          resultado.error.issues[0]?.message ??
            "Descreva o motivo com pelo menos 3 e no máximo 500 caracteres."
        );
        return;
      }
      aoConfirmar(resultado.data);
      return;
    }

    const resultado = AlterarStatusTenantInput.safeParse({ motivo });
    if (!resultado.success) {
      setErro(
        resultado.error.issues[0]?.message ??
          "Descreva o motivo com pelo menos 3 e no máximo 500 caracteres."
      );
      return;
    }
    aoConfirmar({ motivo: resultado.data.motivo });
  }

  return (
    // core/0049 (C8): a moldura comum. Mudança declarada: enquanto grava, Escape e o clique fora não fecham mais
    // (como o `GestaoAdminModal` já fazia), para a pessoa não perder de vista uma ação que está acontecendo.
    <Dialogo rotulo={titulo} aoFechar={aoFechar} fecharDesabilitado={carregando}>
      <form onSubmit={enviar} className="space-y-4" noValidate>
        <h2 className="font-titulo text-lg font-semibold text-gray-900">{titulo}</h2>

        {aviso && <Aviso tom="alerta">{aviso}</Aviso>}

        {pedirCategoria && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-gray-700">
              Categoria{" "}
              <span className="text-gray-400">{categoriaSoNaTrilha ? "(fica só na trilha)" : "(o dono lê no e-mail)"}</span>
            </legend>
            {(Object.keys(ROTULO_CATEGORIA) as CategoriaSuspensao[]).map((chave) => (
              <label key={chave} className="flex items-center gap-2 text-sm text-gray-800">
                <input
                  type="radio"
                  name="categoria"
                  value={chave}
                  checked={categoria === chave}
                  onChange={() => setCategoria(chave)}
                />
                {ROTULO_CATEGORIA[chave]}
              </label>
            ))}
          </fieldset>
        )}

        <div className="space-y-1">
          <label className="text-sm font-medium text-gray-700" htmlFor="motivo">
            Motivo{" "}
            <span className="text-gray-400">
              {pedirCategoria ? "(só na trilha; o dono não vê)" : "(fica registrado na trilha)"}
            </span>
          </label>
          <textarea
            id="motivo"
            ref={textareaRef}
            rows={3}
            maxLength={500}
            // `resize-none`: a alça de redimensionar arrasta o rodapé do dialog para fora da
            // janela e não há o que ganhar — o campo tem teto de 500 caracteres e três linhas
            // já mostram o motivo inteiro na prática.
            className={`${inputClass} resize-none`}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          />
          <div className="flex justify-between text-xs">
            <span className="text-red-600">{erro}</span>
            <span className="text-gray-400">{motivo.trim().length}/500</span>
          </div>
        </div>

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
