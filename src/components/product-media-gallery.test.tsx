// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  ProductMediaGallery,
  type ProductMediaGalleryItem,
} from "./product-media-gallery";

afterEach(cleanup);

const sampleItems: ProductMediaGalleryItem[] = [
  {
    id: "m-1",
    productId: "p-1",
    scope: "GLOBAL",
    mime: "image/png",
    mediaKind: "IMAGE",
    sortOrder: 0,
    altText: "Embalagem frontal do papel A4",
    provenance: "Estúdio SupplyHub",
    license: "Acervo próprio",
    reviewStatus: "APPROVED",
    contentUrl: "/api/products/p-1/media/m-1/file",
  },
  {
    id: "m-2",
    productId: "p-1",
    scope: "GLOBAL",
    mime: "image/webp",
    mediaKind: "IMAGE",
    sortOrder: 1,
    altText: "Detalhe da gramatura do papel A4",
    provenance: "Catálogo oficial do fabricante",
    license: "Autorização do fabricante",
    reviewStatus: "APPROVED",
    contentUrl: "/api/products/p-1/media/m-2/file",
  },
  {
    id: "m-3",
    productId: "p-1",
    scope: "GLOBAL",
    mime: "application/pdf",
    mediaKind: "DOCUMENT",
    sortOrder: 2,
    altText: "Ficha técnica Papel A4 75g",
    provenance: "Fabricante Office",
    license: "Uso comercial B2B",
    reviewStatus: "APPROVED",
    contentUrl: "/api/products/p-1/media/m-3/file",
  },
];

describe("ProductMediaGallery", () => {
  it("hides private media links for unauthenticated guests and offers login CTA", () => {
    render(
      <ProductMediaGallery
        productName="Papel A4"
        authenticated={false}
        loginHref="/login?next=%2Fprodutos%2Fp-1"
        items={sampleItems}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Entrar para visualizar mídia" }),
    ).toHaveAttribute("href", "/login?next=%2Fprodutos%2Fp-1");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("renders images with alt text, provenance, license, accessible fallback on error, and PDF download link", () => {
    render(
      <ProductMediaGallery
        productName="Papel A4"
        authenticated={true}
        loginHref="/login"
        items={sampleItems}
      />,
    );

    const images = screen.getAllByAltText("Embalagem frontal do papel A4");
    expect(images.length).toBeGreaterThan(0);
    expect(screen.getByText(/Estúdio SupplyHub/)).toBeInTheDocument();
    expect(screen.getByText(/Acervo próprio/)).toBeInTheDocument();

    const pdfLink = screen.getByRole("link", { name: /Baixar PDF/i });
    expect(pdfLink).toHaveAttribute(
      "href",
      "/api/products/p-1/media/m-3/file?download=1",
    );

    // Switch to second image via thumbnail button
    fireEvent.click(
      screen.getByRole("button", {
        name: /Ver imagem 2: Detalhe da gramatura do papel A4/i,
      }),
    );
    expect(
      screen.getByText(/Catálogo oficial do fabricante/),
    ).toBeInTheDocument();

    // Simulate image load failure -> accessible fallback shows alt text
    const mainImg = screen.getAllByAltText(
      "Detalhe da gramatura do papel A4",
    )[0];
    fireEvent.error(mainImg);
    expect(screen.getByText("Prévia indisponível")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Detalhe da gramatura do papel A4" }),
    ).toBeInTheDocument();
  });
});
