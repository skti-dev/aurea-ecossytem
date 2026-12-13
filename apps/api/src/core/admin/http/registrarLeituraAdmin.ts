import type { NextFunction, Request, Response } from "express";

/**
 * Registro da **leitura cross-tenant** da área administrativa (0008).
 *
 * ⚠️ **Isto NÃO é fonte de verdade, e a frase precisa continuar aqui.** É log estruturado da
 * aplicação: sem retenção garantida, sem consulta, sem ordenação confiável. Quem precisar
 * responder "quem olhou os dados de quem" com autoridade não vai achar a resposta aqui —
 * decisão **D4** do Augusto, tomada com o custo à vista.
 *
 * ## Por que a leitura não entra na tabela
 *
 * A trilha (`AuditoriaAdmin`) é append-only e cresce com **ação real**. Se a leitura entrasse
 * nela, ela passaria a crescer com **navegação**: cada abertura de tela, cada troca de página,
 * cada F5. A tabela que existe para mostrar o que foi feito ficaria enterrada sob o registro de
 * quem passou os olhos. O meio-termo honesto é este: escrita na tabela imutável, leitura no
 * log — e dito por escrito que a segunda metade é parcial.
 *
 * ## Middleware, e não chamada no handler
 *
 * Montado no router de leitura. Handler é fácil de esquecer quando a quinta rota nascer;
 * middleware não. Mesmo raciocínio da ordem obrigatória de middlewares em `invariantes.md`.
 *
 * ## Só GET
 *
 * As escritas (suspender/reativar) **não** passam por aqui: elas já vão para a tabela de
 * auditoria, que é fonte de verdade. Um log que chamasse escrita de "leitura" mentiria sobre
 * a única coisa que ele existe para contar.
 *
 * ## Registra DEPOIS da resposta
 *
 * No `finish` do response, com o status: uma leitura que terminou em 404 ou 403 é diferente de
 * uma que entregou dados, e o log não deve afirmar que alguém viu o que não viu. E o custo do
 * `console.info` não entra no tempo de resposta.
 */
export function registrarLeituraAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // ⚠️ Só LEITURA. O middleware é montado uma vez para todas as rotas autenticadas — de
  // propósito, porque montar por rota é o que faz a próxima nascer sem registro —, mas as
  // escritas já vão para a TABELA de auditoria, que é fonte de verdade. Registrá-las aqui
  // também as rotularia como "admin.leitura", e um log que chama escrita de leitura mente
  // sobre a única coisa que ele existe para contar. Descoberto rodando o fluxo de verdade.
  if (req.method !== "GET") {
    next();
    return;
  }

  res.on("finish", () => {
    console.info(
      JSON.stringify({
        evento: "admin.leitura",
        adminId: req.admin?.id ?? null,
        adminEmail: req.admin?.email ?? null,
        rota: req.baseUrl + req.path,
        // Alvo quando a rota é sobre um estabelecimento específico. Não é escopo de consulta;
        // é o que torna o log legível ("quem abriu a ficha de quem").
        tenantId: req.params.tenantId ?? req.query.tenantId ?? null,
        status: res.statusCode,
        em: new Date().toISOString()
      })
    );
  });

  next();
}
