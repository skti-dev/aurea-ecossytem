import { injectable } from "tsyringe";
import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import { env } from "../../../env";
import { AppError } from "../../errors/AppError";
import type { IStorageProvider } from "./IStorageProvider";

/**
 * Storage no Cloudflare R2 (API S3-compatible). Bucket PÚBLICO (só imagens de marca),
 * servido por URL direta (`R2_PUBLIC_URL`). Conexão preguiçosa: a api sobe sem as env de
 * R2; se faltar alguma, o upload é **fail-closed** (erro claro, o resto do módulo funciona).
 */
@injectable()
export class R2StorageProvider implements IStorageProvider {
  private cliente: S3Client | null = null;

  configurado(): boolean {
    return Boolean(
      env.R2_ACCOUNT_ID &&
        env.R2_ACCESS_KEY_ID &&
        env.R2_SECRET_ACCESS_KEY &&
        env.R2_BUCKET &&
        env.R2_PUBLIC_URL
    );
  }

  private obterCliente(): { cliente: S3Client; bucket: string } {
    if (!this.configurado()) {
      throw new AppError(
        "Envio de imagens indisponível: storage não configurado.",
        503,
        "STORAGE_INDISPONIVEL"
      );
    }
    if (!this.cliente) {
      this.cliente = new S3Client({
        region: "auto",
        endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: env.R2_ACCESS_KEY_ID as string,
          secretAccessKey: env.R2_SECRET_ACCESS_KEY as string
        }
      });
    }
    return { cliente: this.cliente, bucket: env.R2_BUCKET as string };
  }

  async salvar(chave: string, corpo: Buffer, contentType: string): Promise<void> {
    const { cliente, bucket } = this.obterCliente();
    await cliente.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: chave,
        Body: corpo,
        ContentType: contentType
      })
    );
  }

  async remover(chave: string): Promise<void> {
    const { cliente, bucket } = this.obterCliente();
    await cliente.send(new DeleteObjectCommand({ Bucket: bucket, Key: chave }));
  }

  urlPublica(chave: string): string {
    const base = (env.R2_PUBLIC_URL as string).replace(/\/+$/, "");
    return `${base}/${chave}`;
  }
}
