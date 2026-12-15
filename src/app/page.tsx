import Link from "next/link";
import { FileText, Search, Send, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getDb } from "@/db";
import { listSegments } from "@/modules/catalog";

export const dynamic = "force-dynamic";

const steps = [
  {
    icon: Search,
    title: "Busque o produto",
    text: "Pesquise no catálogo de qualquer segmento e veja quem atende sua região.",
  },
  {
    icon: Send,
    title: "Envie a cotação",
    text: "Escolha fornecedores específicos ou envie para todos os elegíveis.",
  },
  {
    icon: FileText,
    title: "Compare propostas",
    text: "Preço por unidade, descontos por quantidade, frete, prazo e pagamento B2B.",
  },
  {
    icon: Truck,
    title: "Feche o pedido",
    text: "Um pedido por fornecedor vencedor, com acompanhamento até a entrega.",
  },
];

export default async function Home() {
  let segments: Awaited<ReturnType<typeof listSegments>> = [];
  try {
    segments = await listSegments(getDb());
  } catch (error) {
    console.error("[home:segments]", error);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-16 px-4 py-12">
      <section className="space-y-6 text-center">
        <Badge variant="secondary">Compras B2B em vários segmentos</Badge>
        <h1 className="mx-auto max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
          Cote insumos com vários fornecedores de uma vez
        </h1>
        <p className="mx-auto max-w-2xl text-lg text-muted-foreground">
          Fornecedores de qualquer área expõem seus produtos. Sua empresa busca,
          envia a cotação e recebe propostas com frete, descontos por quantidade
          e condições de pagamento.
        </p>
        <form action="/buscar" className="mx-auto flex max-w-xl gap-2">
          <Input
            name="q"
            placeholder="Ex.: papel A4 ou luva nitrílica"
            aria-label="Buscar produtos"
            className="h-10"
          />
          <button
            type="submit"
            className={buttonVariants({ size: "lg" }) + " h-10 px-4"}
          >
            Buscar
          </button>
        </form>
      </section>

      <section className="space-y-6">
        <h2 className="text-2xl font-semibold">Como funciona</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((step, index) => (
            <Card key={step.title} size="sm">
              <CardHeader>
                <step.icon className="size-5 text-primary" />
                <CardTitle>
                  {index + 1}. {step.title}
                </CardTitle>
                <CardDescription>{step.text}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-6">
        <div className="flex items-end justify-between gap-4">
          <h2 className="text-2xl font-semibold">Segmentos</h2>
          <Link
            href="/segmentos"
            className={buttonVariants({ variant: "link" })}
          >
            Ver todos
          </Link>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {segments.map((segment) => (
            <Card key={segment.slug}>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <CardTitle>{segment.name}</CardTitle>
                  {segment.isRegulated && (
                    <Badge variant="outline">Regulado</Badge>
                  )}
                </div>
                {segment.description && (
                  <CardDescription>{segment.description}</CardDescription>
                )}
              </CardHeader>
              <CardContent>
                <Link
                  href={`/buscar?segmento=${segment.slug}`}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Ver produtos
                </Link>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="rounded-xl bg-muted p-8 text-center">
        <h2 className="text-2xl font-semibold">É fornecedor?</h2>
        <p className="mx-auto mt-2 max-w-xl text-muted-foreground">
          Cadastre seu catálogo, defina onde atende e receba cotações por e-mail
          com link direto para responder, inclusive pelo WhatsApp.
        </p>
        <Link
          href="/fornecedores"
          className={buttonVariants({ className: "mt-4" })}
        >
          Quero vender no SupplyHub
        </Link>
      </section>
    </div>
  );
}
