import { useMemo, useState } from "react";
import { Button } from "./button.js";
import { BottomSheet } from "./bottom-sheet.js";
import { LIMITE_TEXTO_WHATSAPP, formatarTelefone, montarLinkWhatsApp } from "./whatsapp.js";

/** Uma mensagem sugerida: rótulo do atalho + o texto que preenche o editor. */
export interface MensagemSugerida {
  /** Rótulo curto do atalho (ex.: "Lembrete"). */
  rotulo: string;
  /** Texto que entra no editor ao escolher o atalho. Editável antes de enviar. */
  texto: string;
}

/**
 * Botão que abre uma conversa de WhatsApp com um texto sugerido (0016).
 *
 * NÃO envia nada — abre `wa.me` numa aba nova para a pessoa enviar do próprio WhatsApp dela.
 * Sem API, sem custo, sem template aprovado (ver o spike do #17). Componente **sem domínio**:
 * recebe telefone e mensagens prontas; quem sabe o que é uma reserva é quem chama.
 *
 * Não renderiza nada se o telefone não sobreviver à normalização — assim um dado ruim no banco
 * nunca vira um link que abre conversa com o número errado.
 */
export function BotaoWhatsApp({
  telefone,
  mensagens = [],
  rotulo = "WhatsApp",
  titulo = "Falar no WhatsApp",
  className
}: {
  telefone: string | null | undefined;
  mensagens?: MensagemSugerida[];
  rotulo?: string;
  titulo?: string;
  className?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState("");

  // Só valida o número aqui: se não der link, o botão nem existe.
  const telefoneValido = useMemo(
    () => (telefone ? montarLinkWhatsApp(telefone) !== null : false),
    [telefone]
  );

  if (!telefone || !telefoneValido) return null;

  const url = montarLinkWhatsApp(telefone, texto);
  const restantes = LIMITE_TEXTO_WHATSAPP - texto.length;

  /**
   * Semear o texto AQUI (e não num efeito por `aberto`) é deliberado: `mensagens` é um array novo
   * a cada render de quem chama, então um efeito que dependesse dele sobrescreveria o que a
   * pessoa já editou; e omiti-lo das dependências exigiria silenciar o lint. Semear no clique
   * acerta o momento exato — uma vez, na abertura.
   */
  function abrirEditor() {
    setTexto(mensagens[0]?.texto ?? "");
    setAberto(true);
  }

  function abrirConversa() {
    if (!url) return;
    // `noopener` fecha o tabnabbing (a página aberta não recebe `window.opener` e portanto não
    // consegue navegar a aba do painel para outro lugar).
    window.open(url, "_blank", "noopener,noreferrer");
    setAberto(false);
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={className}
        onClick={abrirEditor}
        title={`Falar no WhatsApp (${formatarTelefone(telefone)})`}
      >
        {rotulo}
      </Button>

      <BottomSheet
        aberto={aberto}
        onFechar={() => setAberto(false)}
        titulo={titulo}
        subtitulo={formatarTelefone(telefone)}
        rodape={
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-xs ${restantes < 0 ? "text-red-600" : "text-gray-400"}`}
              aria-live="polite"
            >
              {restantes < 0
                ? `${-restantes} caractere(s) além do limite`
                : `${restantes} restantes`}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setAberto(false)}>
                Cancelar
              </Button>
              <Button size="sm" onClick={abrirConversa} disabled={restantes < 0}>
                Abrir conversa
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          {mensagens.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {mensagens.map((m) => (
                <Button
                  key={m.rotulo}
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="border border-gray-200"
                  onClick={() => setTexto(m.texto)}
                >
                  {m.rotulo}
                </Button>
              ))}
            </div>
          )}

          <label className="flex flex-col gap-1 text-sm">
            <span className="text-gray-600">Mensagem</span>
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              rows={6}
              // `resize-none` (core/0042, #63): a alça arrastava o rodapé do sheet para fora da janela.
              className="w-full resize-none rounded-md border border-gray-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primaria-400"
              placeholder="Escreva a mensagem…"
            />
          </label>

          <p className="text-xs text-gray-400">
            A conversa abre no seu WhatsApp — a mensagem só é enviada quando você mandar por lá.
          </p>
        </div>
      </BottomSheet>
    </>
  );
}
