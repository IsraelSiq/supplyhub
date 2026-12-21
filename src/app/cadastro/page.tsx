import { AuthForm } from "@/modules/auth-orgs/auth-form";
import { sanitizeReturnPath } from "@/modules/auth-orgs/redirect";

export default async function RegistrationPage({
  searchParams,
}: {
  searchParams?: Promise<{ next?: string | string[] }>;
}) {
  const params = searchParams ? await searchParams : undefined;
  const nextPath = sanitizeReturnPath(params?.next, "");
  return <AuthForm register nextPath={nextPath || undefined} />;
}
