import { useState } from "react";
import { Button } from "@aurea/ui";
import { Aviso } from "../../components/campos.js";
import { useToast } from "../../contexts/ToastContext.js";

interface Props {
  codigos: string[];
  aoConfirmar: () => void;
}

/** Nome do arquivo baixado. Sem data no nome: só existe um conjunto válido por vez. */
const ARQUIVO = "aurea-codigos-de-recuperacao.txt";

/**
 * Os 10 códigos de recuperação — **a única vez que eles aparecem**.
 *
 * ## Por que esta tela tem uma trava
 *
 * A api os devolve uma vez e guarda só o hash. **Não existe rota que os liste de novo.** Quem
 * fechar a aba aqui perde os dez, e o caminho de volta é apagar a linha em `platform_admins` e
 * recriar a conta pelo CLI — operação de quem tem acesso ao servidor.
 *
 * Por isso: copiar, baixar, **e** uma confirmação explícita antes de liberar a entrada. Sem a
 * marcação, o botão não funciona. É o padrão de GitHub e Google, e é o único momento do produto
 * em que travar o caminho vale mais que a fluidez.
 *
 * ⚠️ **Esta tela não guarda os códigos em lugar nenhum** — nem contexto, nem storage. Eles
 * vivem no estado daqui e somem com ela. Guardá-los para "mostrar de novo depois" seria criar
 * uma segunda cópia de dez credenciais de quebra-vidro, exatamente o que o servidor evita
 * guardando só o hash.
 */
export function PassoCodigos({ codigos, aoConfirmar }: Props) {
  const [guardou, setGuardou] = useState(false);
  const toast = useToast();

  const texto = codigos.join("\n");

  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      toast.sucesso("Códigos copiados.");
    } catch {
      toast.erro("Não foi possível copiar. Selecione e copie à mão.");
    }
  }

  function baixar() {
    const blob = new Blob([`${texto}\n`], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = ARQUIVO;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-gray-800">Guarde seus códigos de recuperação</h2>
        <p className="text-sm text-gray-600">
          Eles são a sua entrada se você perder o telefone.
        </p>
      </div>

      <Aviso tom="alerta">
        <strong>Estes códigos aparecem uma única vez.</strong> Não há como vê-los de novo — o
        servidor guarda só uma versão embaralhada deles. Se você perder os dez, a conta precisa
        ser recriada por alguém com acesso ao servidor.
      </Aviso>

      {/*
        ⚠️ **Uma coluna, em qualquer largura** — e a conta fecha o assunto. Cada código tem 24
        caracteres (`AtivarTotpAdminService.ts:79`, `gerarToken().slice(0, 24)`) e o cartão do
        login é `max-w-md`: 448px menos o `p-6` do cartão e o `p-3` da caixa deixam ~376px de
        conteúdo, ou ~184px por coluna num grid de duas. Vinte e quatro caracteres em monoespaçado
        `text-sm` medem ~202px. **Duas colunas nunca couberam** — nem no desktop, porque o cartão
        não cresce com a tela. O sintoma só apareceu no telefone porque lá sobra menos.

        O `break-all` é o cinto: os códigos são base64url e trazem `-` e `_`, que são pontos de
        quebra naturais. Sem ele, um código quebra no hífen e a segunda metade invade a linha de
        baixo — que foi exatamente o que se viu na tela.
      */}
      <ul className="grid grid-cols-1 gap-1.5 rounded-lg border bg-gray-50 p-3 font-mono text-sm">
        {codigos.map((codigo) => (
          <li key={codigo} className="select-all break-all text-gray-800">
            {codigo}
          </li>
        ))}
      </ul>

      <div className="flex gap-2">
        <Button type="button" variant="outline" className="flex-1" onClick={copiar}>
          Copiar
        </Button>
        <Button type="button" variant="outline" className="flex-1" onClick={baixar}>
          Baixar .txt
        </Button>
      </div>

      {/*
        Honestidade sobre o custo do download: o arquivo fica em claro na pasta de Downloads.
        A alternativa (só clipboard) trocaria esse risco por um pior — quem clica em copiar e
        fecha a aba sem colar perde tudo.
      */}
      <p className="text-xs text-gray-500">
        O arquivo baixado fica <strong>sem proteção</strong> na sua pasta de downloads. O melhor
        lugar para estes códigos é o seu gerenciador de senhas.
      </p>

      <label className="flex items-start gap-2 text-sm text-gray-700">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-gray-300"
          checked={guardou}
          onChange={(e) => setGuardou(e.target.checked)}
        />
        <span>Guardei os códigos em lugar seguro.</span>
      </label>

      <Button type="button" className="w-full" disabled={!guardou} onClick={aoConfirmar}>
        Entrar na área administrativa
      </Button>
    </div>
  );
}
