/**
 * Abstração de storage de objetos (imagens de marca — 0008). A impl padrão é o R2
 * (Cloudflare), mas os serviços dependem só desta interface (testes usam um fake).
 */
export interface IStorageProvider {
  /** `true` se o storage está configurado (env presente). Upload é fail-closed se `false`. */
  configurado(): boolean;
  /** Grava o objeto na `chave` (gerada pelo servidor) com o `contentType` já validado. */
  salvar(chave: string, corpo: Buffer, contentType: string): Promise<void>;
  /** Remove o objeto da `chave` (idempotente). */
  remover(chave: string): Promise<void>;
  /** URL pública direta do objeto (bucket público). */
  urlPublica(chave: string): string;
}
