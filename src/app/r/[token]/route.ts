import { NextResponse } from "next/server";

export async function GET(
  _: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const target = /^[A-Za-z0-9_-]{43}$/.test(token)
    ? `/responder/${token}`
    : "/responder/invalido";
  return new NextResponse(null, {
    status: 307,
    headers: {
      Location: target,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
