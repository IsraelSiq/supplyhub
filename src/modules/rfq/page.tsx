import { notFound, redirect } from "next/navigation";
import { AuthError } from "@/modules/auth-orgs/errors";
import { buildAuthHref } from "@/modules/auth-orgs/redirect";
import { layout } from "./client";

export function pageError(
  error: unknown,
  publicPage = false,
  returnPath?: string,
) {
  if (!(error instanceof AuthError)) throw error;
  if (!publicPage && error.status === 401)
    redirect(buildAuthHref("/login", returnPath));
  if (!publicPage && error.status === 404) notFound();
  return (
    <p role="alert" className={layout}>
      {error.message}
    </p>
  );
}
