import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { createS3Driver } from "./s3";

it("writes, reads and deletes a private object using a path-style S3 endpoint", async () => {
  const key = randomUUID();
  const bucket = "private-bucket";
  const bytes = Buffer.from("%PDF-1.7");
  const requests: {
    method?: string;
    path?: string;
    acl?: string;
    mime?: string;
  }[] = [];
  let object: Buffer | undefined;
  const server = createServer(async (request, response) => {
    requests.push({
      method: request.method,
      path: request.url,
      acl: request.headers["x-amz-acl"] as string | undefined,
      mime: request.headers["content-type"],
    });
    if (request.method === "PUT") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      object = Buffer.concat(chunks);
      response.end();
    } else if (request.method === "GET") {
      response.end(object);
    } else if (request.method === "DELETE") {
      object = undefined;
      response.writeHead(204).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const driver = createS3Driver({
      endpoint: `http://127.0.0.1:${port}/storage/v1/s3`,
      region: "auto",
      bucket,
      accessKeyId: "test",
      secretAccessKey: "test",
    });
    await driver.put(key, bytes, "application/pdf");
    expect(await driver.read(key)).toEqual(new Uint8Array(bytes));
    await driver.delete(key);
    expect(object).toBeUndefined();
    expect(requests.map(({ method }) => method)).toEqual([
      "PUT",
      "GET",
      "DELETE",
    ]);
    for (const { path, acl } of requests) {
      expect(path?.split("?")[0]).toBe(`/storage/v1/s3/${bucket}/${key}`);
      expect(acl).toBeUndefined();
    }
    expect(requests[0].mime).toBe("application/pdf");
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
