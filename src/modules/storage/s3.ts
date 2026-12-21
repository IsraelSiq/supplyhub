import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { assertObjectKey, type StorageDriver } from "./service";

type S3Settings = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export function createS3Driver({
  bucket,
  endpoint,
  region,
  accessKeyId,
  secretAccessKey,
}: S3Settings): StorageDriver {
  const client = new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  function object(key: string) {
    assertObjectKey(key);
    return { Bucket: bucket, Key: key };
  }

  return {
    async put(key, bytes, mime) {
      await client.send(
        new PutObjectCommand({
          ...object(key),
          Body: bytes,
          ContentType: mime,
        }),
      );
    },
    async read(key) {
      const { Body } = await client.send(new GetObjectCommand(object(key)));
      if (!Body) throw new Error("Storage response did not contain an object.");
      return new Uint8Array(await Body.transformToByteArray());
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand(object(key)));
    },
  };
}
