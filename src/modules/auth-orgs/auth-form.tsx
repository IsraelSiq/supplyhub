"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  AddressFields,
  CompanyKind,
  Field,
  addressValues,
  inputValue,
  sendForm,
} from "./form-controls";
import { buildAuthHref, sanitizeReturnPath } from "./redirect";

export function AuthForm({
  register = false,
  nextPath,
}: {
  register?: boolean;
  nextPath?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const destination = sanitizeReturnPath(nextPath);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const credentials = {
      email: inputValue(form, "email"),
      password: inputValue(form, "password"),
    };
    setError("");
    setPending(true);
    try {
      await sendForm(
        register ? "/api/auth/register" : "/api/auth/login",
        "POST",
        register
          ? {
              ...credentials,
              name: inputValue(form, "name"),
              legalName: inputValue(form, "legalName"),
              cnpj: inputValue(form, "cnpj"),
              kind: inputValue(form, "kind"),
              ...addressValues(form),
            }
          : credentials,
      );
      router.replace(destination);
      router.refresh();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Não foi possível continuar.",
      );
      setPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg space-y-6 px-4 py-12">
      <div>
        <h1 className="text-2xl font-semibold">
          {register ? "Cadastrar empresa" : "Entrar no SupplyHub"}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {register
            ? "Crie sua conta para comprar e vender como pessoa jurídica."
            : "Acesse o perfil da sua empresa."}
        </p>
      </div>
      <form method="post" onSubmit={submit} className="space-y-4">
        <fieldset disabled={pending} className="space-y-4">
          {register && (
            <>
              <Field
                label="Seu nome"
                name="name"
                autoComplete="name"
                maxLength={150}
                required
              />
              <Field
                label="Razão social"
                name="legalName"
                autoComplete="organization"
                maxLength={200}
                required
              />
              <Field label="CNPJ" name="cnpj" maxLength={18} required />
              <CompanyKind name="kind" defaultValue="BUYER" />
              <AddressFields />
            </>
          )}
          <Field
            label="E-mail"
            name="email"
            type="email"
            autoComplete="username"
            maxLength={254}
            required
          />
          <Field
            label="Senha"
            name="password"
            type="password"
            autoComplete={register ? "new-password" : "current-password"}
            minLength={register ? 12 : undefined}
            maxLength={128}
            required
          />
          {register && (
            <p className="text-sm text-muted-foreground">
              Use pelo menos 12 caracteres.
            </p>
          )}
          <Button type="submit">
            {pending ? "Aguarde…" : register ? "Cadastrar" : "Entrar"}
          </Button>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>
      <Link
        href={buildAuthHref(register ? "/login" : "/cadastro", nextPath)}
        className="text-sm text-primary underline"
      >
        {register ? "Já tenho uma conta" : "Cadastrar minha empresa"}
      </Link>
    </div>
  );
}
