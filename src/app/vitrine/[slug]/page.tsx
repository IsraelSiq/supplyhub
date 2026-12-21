import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { SupplierShowcaseView } from "@/components/supplier-showcase";
import { getDb } from "@/db";
import { currentViewer } from "@/modules/auth-orgs/viewer";
import { getPublicSupplierShowcase } from "@/modules/suppliers/public-profile";

export const dynamic = "force-dynamic";

const loadShowcase = cache((slug: string, includeUnpublished: boolean) =>
  getPublicSupplierShowcase(getDb(), slug, { includeUnpublished }),
);

async function canModeratePreview() {
  try {
    return Boolean((await currentViewer())?.isPlatformAdmin);
  } catch {
    return false;
  }
}

type PageParams = Promise<{ slug: string }>;
type PageSearchParams = Promise<{ preview?: string }>;

async function previewAccess(searchParams: PageSearchParams) {
  const preview = (await searchParams).preview === "1";
  return preview && (await canModeratePreview());
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: PageParams;
  searchParams: PageSearchParams;
}): Promise<Metadata> {
  const includeUnpublished = await previewAccess(searchParams);
  const supplier = await loadShowcase((await params).slug, includeUnpublished);
  if (!supplier) return { title: "Fornecedor · SupplyHub" };
  const indexable = supplier.indexingAllowed && !includeUnpublished;
  return {
    title: `${supplier.name} · Fornecedor B2B · SupplyHub`,
    description:
      supplier.headline ??
      supplier.description?.slice(0, 155) ??
      `Vitrine comercial pública de ${supplier.name} no SupplyHub.`,
    robots: indexable
      ? { index: true, follow: true }
      : { index: false, follow: false },
  };
}

export default async function PublicSupplierShowcasePage({
  params,
  searchParams,
}: {
  params: PageParams;
  searchParams: PageSearchParams;
}) {
  const includeUnpublished = await previewAccess(searchParams);
  const supplier = await loadShowcase((await params).slug, includeUnpublished);
  if (!supplier) notFound();
  return (
    <SupplierShowcaseView supplier={supplier} preview={includeUnpublished} />
  );
}
