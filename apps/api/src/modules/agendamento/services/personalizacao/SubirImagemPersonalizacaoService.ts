import { randomBytes } from "crypto";
import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { imageSize } from "image-size";
import type { Personalizacao, TipoImagemPersonalizacao } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { IStorageProvider } from "../../../../shared/infra/storage/IStorageProvider";
import { mapPersonalizacao, personalizacaoSelect } from "../selects";

/** Teto de tamanho e dimensão do arquivo (anti-abuso do upload). */
const LIMITE_BYTES = 2 * 1024 * 1024; // ~2 MB
const DIMENSAO_MAX = 2000; // px

/**
 * Formatos aceitos, indexados pelo tipo detectado PELOS BYTES (`image-size`). O `<ext>` e
 * o `Content-Type` gravado saem daqui — nunca do nome/mimetype do cliente. SVG fica de
 * fora de propósito (evita script embutido servido do bucket público → stored-XSS).
 */
const FORMATOS: Record<string, { ext: string; contentType: string }> = {
  png: { ext: "png", contentType: "image/png" },
  jpg: { ext: "jpg", contentType: "image/jpeg" },
  webp: { ext: "webp", contentType: "image/webp" }
};

interface Entrada {
  tenantId: string;
  tipo: TipoImagemPersonalizacao;
  buffer: Buffer;
}

/**
 * Sobe uma imagem de marca (logo/ícone) para o R2 (0008). INVARIANTES:
 * - Isolamento: a chave usa um **prefixo opaco por tenant** (`midiaPrefixo`) — o `tenantId`
 *   nunca aparece na URL pública.
 * - Superfície (upload endurecido): tipo validado **pelos bytes**; teto de tamanho/dimensão;
 *   `<ext>`/`Content-Type` derivados do tipo validado; chave gerada pelo servidor; sem SVG.
 * - Fail-closed: se o storage não está configurado, recusa com erro claro (não 500 mudo).
 */
@injectable()
export class SubirImagemPersonalizacaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("StorageProvider") private readonly storage: IStorageProvider
  ) {}

  async execute({ tenantId, tipo, buffer }: Entrada): Promise<Personalizacao> {
    if (!this.storage.configurado()) {
      throw new AppError(
        "Envio de imagens indisponível no momento.",
        503,
        "STORAGE_INDISPONIVEL"
      );
    }
    if (!buffer?.length) {
      throw new AppError("Arquivo vazio.", 400, "IMAGEM_INVALIDA");
    }
    if (buffer.length > LIMITE_BYTES) {
      throw new AppError("Imagem muito grande (máx. 2 MB).", 400, "IMAGEM_GRANDE");
    }

    // Validação PELOS BYTES (não confia no mimetype declarado pelo cliente).
    let dim;
    try {
      dim = imageSize(buffer);
    } catch {
      throw new AppError("Arquivo não é uma imagem válida.", 400, "IMAGEM_INVALIDA");
    }
    const fmt = dim.type ? FORMATOS[dim.type] : undefined;
    if (!fmt) {
      throw new AppError(
        "Formato não suportado. Use PNG, JPG ou WebP.",
        400,
        "IMAGEM_TIPO"
      );
    }
    if (
      !dim.width ||
      !dim.height ||
      dim.width > DIMENSAO_MAX ||
      dim.height > DIMENSAO_MAX
    ) {
      throw new AppError(
        `Dimensão inválida (máx. ${DIMENSAO_MAX}px por lado).`,
        400,
        "IMAGEM_DIMENSAO"
      );
    }

    // Prefixo opaco por tenant (reusa o existente; gera no 1º upload).
    const atual = await this.prisma.personalizacaoAgendamento.findUnique({
      where: { tenantId },
      select: { midiaPrefixo: true, logoKey: true, iconeFundoKey: true }
    });
    const prefixo = atual?.midiaPrefixo ?? randomBytes(12).toString("hex");
    const sufixo = randomBytes(6).toString("hex");
    const chave = `personalizacao/${prefixo}/${tipo}-${sufixo}.${fmt.ext}`;

    await this.storage.salvar(chave, buffer, fmt.contentType);

    const dados =
      tipo === "logo" ? { logoKey: chave } : { iconeFundoKey: chave };
    const row = await this.prisma.personalizacaoAgendamento.upsert({
      where: { tenantId },
      create: { tenantId, midiaPrefixo: prefixo, ...dados },
      update: { midiaPrefixo: prefixo, ...dados },
      select: personalizacaoSelect
    });

    // Remove o objeto antigo (troca de imagem) — best-effort, não bloqueia a resposta.
    const antiga = tipo === "logo" ? atual?.logoKey : atual?.iconeFundoKey;
    if (antiga && antiga !== chave) {
      try {
        await this.storage.remover(antiga);
      } catch {
        // objeto órfão no bucket é tolerável; não falha o upload novo.
      }
    }

    return mapPersonalizacao(row);
  }
}
