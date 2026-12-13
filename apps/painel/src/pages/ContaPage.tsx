import { Card, TituloSecao } from "../components/campos";
import { CardEstabelecimento } from "../components/CardEstabelecimento";
import { CardSenha } from "../components/CardSenha";
import { useAuth } from "../contexts/AuthContext";

/**
 * Tela "Conta" (core/0021) — os dados de quem está logado e a troca de senha.
 *
 * É o lugar que o roadmap (#78, da 0016) previu para os dados de CONTA: fora do paywall, ao lado
 * de Assinatura e Recebimentos, porque quem está com a assinatura vencida e desconfia de uma
 * invasão precisa trocar a senha. Para todos os papéis. Abre pelo botão "Conta" do cabeçalho (a
 * barra de baixo do celular já está no limite de colunas).
 *
 * Nome e e-mail vêm do `user` do `AuthContext`, que é o `/auth/me` e sobrevive ao F5.
 *
 * Desde a core/0040 (#78), o NOME DO ESTABELECIMENTO mora aqui (antes, na Personalização, atrás do
 * paywall): quem está com a assinatura vencida renomeia pela tela. O dono vê também o histórico.
 */
export function ContaPage() {
  const { user } = useAuth();

  return (
    <div className="space-y-4">
      <TituloSecao>Conta</TituloSecao>

      <CardEstabelecimento />

      <Card>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-xs text-gray-500">Nome</dt>
            <dd className="font-medium text-gray-800">{user?.nome}</dd>
          </div>
          <div>
            <dt className="text-xs text-gray-500">E-mail de acesso</dt>
            <dd className="break-all font-medium text-gray-800">{user?.email}</dd>
          </div>
        </dl>
      </Card>

      <CardSenha />
    </div>
  );
}
