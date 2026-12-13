import "express";

declare global {
  namespace Express {
    interface Request {
      /** Tenant resolvido pela request (isolamento multi-tenant). */
      tenant?: { id: string; slug: string };
      /** Usuário autenticado do assinante (superfície privada). */
      user?: { id: string; tenantId: string; role: string };
      /**
       * Super-admin da plataforma autenticado (superfície administrativa, 0008).
       *
       * ⚠️ **Campo PRÓPRIO, e nunca `req.user`.** O `withTenant` resolve o tenant a partir de
       * `req.user.tenantId` — é assim que a invariante 1 vale em toda rota privada. Se o
       * `ensureAdmin` populasse `req.user`, uma rota administrativa que um dia ganhasse
       * `withTenant` (por cópia de outra rota, por refatoração, por descuido) passaria a
       * resolver um tenant em silêncio, e a exceção DECLARADA à invariante 1 viraria uma
       * exceção ACIDENTAL — que é a única espécie que não se audita.
       *
       * Sem `tenantId` de propósito: a conta de plataforma não pertence a estabelecimento
       * nenhum, e um campo aqui convidaria a inventar um.
       */
      admin?: { id: string; email: string };
      /**
       * Consumidor-final com sessão NUM estabelecimento (agendamento/0023), preenchido só pelo
       * `comSessaoConsumidor`, e só quando a sessão é do mesmo tenant do slug.
       *
       * ⚠️ **Campo PRÓPRIO, e nunca `req.user`** — pelo mesmo motivo do `admin` acima, com um
       * agravante: aqui a rota é PÚBLICA e já roda `withTenant`. Se a sessão do consumidor
       * populasse `req.user`, o `withTenant` passaria a resolver o tenant a partir dela em vez do
       * slug, e a superfície anônima ganharia uma segunda fonte de tenant.
       *
       * Sem `tenantId`: o tenant da requisição é `req.tenant`, e a sessão só existe aqui quando é
       * dele.
       */
      consumidor?: {
        id: string;
        email: string;
        nome: string | null;
        telefone: string | null;
        sessaoId: string;
      };
    }
  }
}

export {};
