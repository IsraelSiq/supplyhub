// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductMediaManager } from "./product-media-manager";

const products = [{ id: "prod-1", name: "Papel A4 75g", brand: "Report" }];

describe("ProductMediaManager", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "POST") {
          return new Response(
            JSON.stringify({
              media: {
                id: "media-1",
                productId: "prod-1",
                organizationId: "org-1",
                scope: "TENANT",
                sourceType: "UPLOAD",
                mime: "image/png",
                mediaKind: "IMAGE",
                sortOrder: 0,
                altText: "Foto frontal",
                provenance: "Catálogo",
                license: "Autorizada",
                reviewStatus: "PENDING",
                reviewNote: null,
                contentUrl: "/api/products/prod-1/media/media-1/file",
              },
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("resets the file input DOM value after a successful upload so a second upload works cleanly", async () => {
    render(<ProductMediaManager products={products} organizationId="org-1" />);

    const fileInput = screen.getByLabelText(
      /Arquivo \(PNG, JPG, WEBP ou PDF/i,
    ) as HTMLInputElement;
    const altInput = screen.getByLabelText(/Texto alternativo/i);
    const provenanceInput = screen.getByLabelText(/Origem \/ Proveniência/i);
    const licenseInput = screen.getByLabelText(/Licença de uso/i);
    const submitButton = screen.getByRole("button", { name: /Salvar mídia/i });

    const firstFile = new File(
      [new Uint8Array([137, 80, 78, 71])],
      "foto-1.png",
      {
        type: "image/png",
      },
    );
    Object.defineProperty(fileInput, "value", {
      writable: true,
      configurable: true,
      value: "C:\\fakepath\\foto-1.png",
    });
    fireEvent.change(fileInput, { target: { files: [firstFile] } });
    fireEvent.change(altInput, { target: { value: "Foto frontal 1" } });
    fireEvent.change(provenanceInput, { target: { value: "Fabricante" } });
    fireEvent.change(licenseInput, { target: { value: "Autorizada" } });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByText(/Mídia enviada com sucesso/i)).toBeTruthy();
    });

    expect(fileInput.value).toBe("");

    // Selecting a second file (even with the same filename) and submitting again works without "Selecione um arquivo" error.
    const secondFile = new File(
      [new Uint8Array([137, 80, 78, 71])],
      "foto-1.png",
      { type: "image/png" },
    );
    fireEvent.change(fileInput, { target: { files: [secondFile] } });
    fireEvent.change(altInput, { target: { value: "Foto frontal 2" } });
    fireEvent.change(provenanceInput, { target: { value: "Fabricante" } });
    fireEvent.change(licenseInput, { target: { value: "Autorizada" } });
    fireEvent.click(submitButton);

    await waitFor(() => {
      const fetchMock = vi.mocked(globalThis.fetch);
      const postCalls = fetchMock.mock.calls.filter(
        ([, init]) => init?.method === "POST",
      );
      expect(postCalls).toHaveLength(2);
    });
    expect(screen.queryByText(/Selecione um arquivo/i)).toBeNull();
  });
});
