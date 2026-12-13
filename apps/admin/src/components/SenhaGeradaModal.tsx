import { useEffect, useState } from "react";
import { Button } from "@aurea/ui";
import { useSessaoAdmin } from "../contexts/SessaoAdminContext.js";
import { Aviso } from "./campos.js";
import { Dialogo } from "./Dialogo.js";

/**
 * A senha gerada pela gestão de contas (core/0044), mostrada **uma única vez**.
 *
 * ## Por que mora no `AppRoutes`, e não na página
 *
 * Redefinir a PRÓPRIA senha encerra a sessão (o token morreu no servidor). Montado dentro da página protegida, o
 * modal desmontaria junto com ela no redirecionamento para o login — com a senha nova dentro (CR1 da crítica). Aqui
 * ele fica acima das rotas e sobrevive à troca de tela.
 *
 * ## Só fecha depois de "copiei"
 *
 * Não há como ver a senha de novo: o banco guarda o hash. Fechar sem querer obrigaria outra redefinição (e, na
 * própria conta sendo o único admin ativo, só o CLI de volta). Por isso o botão de fechar só habilita com a caixa
 * marcada, e `Esc`/clique fora não fecham.
 */
export function SenhaGeradaModal() {
  const { senhaParaMostrar, esquecerSenha } = useSessaoAdmin();
  const [copiou, setCopiou] = useState(false);
  const [confirmou, setConfirmou] = useState(false);

  useEffect(() => {
    setCopiou(false);
    setConfirmou(false);
  }, [senhaParaMostrar]);

  if (!senhaParaMostrar) return null;
  const { senha, email, titulo, propria } = senhaParaMostrar;

  async function copiar() {
    try {
      await navigator.clipboard.writeText(senha);
      setCopiou(true);
    } catch {
      // Sem permissão de área de transferência (http sem TLS, navegador antigo): a senha continua selecionável.
      setCopiou(false);
    }
  }

  return (
    // Sem `aoFechar`: nada fecha por fora, de propósito. Só a confirmação "guardei" fecha (core/0044).
    <Dialogo rotulo={titulo}>
      <div className="space-y-4">
        <h2 className="font-titulo text-lg font-semibold text-gray-900">{titulo}</h2>

        <p className="text-sm text-gray-700">
          Senha de <span className="font-medium">{email}</span>:
        </p>

        <div className="flex items-center gap-2">
          <code className="flex-1 select-all break-all rounded-md border bg-gray-50 px-3 py-2 font-mono text-sm text-gray-900">
            {senha}
          </code>
          <Button type="button" variant="outline" onClick={copiar}>
            {copiou ? "Copiada" : "Copiar"}
          </Button>
        </div>

        <Aviso tom="alerta">
          Esta senha <strong>não será mostrada de novo</strong> — o sistema guarda só uma versão cifrada.
          {propria
            ? " Sua sessão foi encerrada: entre de novo com ela e o código do seu autenticador."
            : " Repasse-a à pessoa por um canal seguro. No primeiro acesso de uma conta nova, ela ativa o próprio autenticador."}
        </Aviso>

        <label className="flex items-center gap-2 text-sm text-gray-800">
          <input type="checkbox" checked={confirmou} onChange={(e) => setConfirmou(e.target.checked)} />
          Copiei e guardei a senha
        </label>

        <div className="flex justify-end">
          <Button type="button" disabled={!confirmou} onClick={esquecerSenha}>
            Fechar
          </Button>
        </div>
      </div>
    </Dialogo>
  );
}
