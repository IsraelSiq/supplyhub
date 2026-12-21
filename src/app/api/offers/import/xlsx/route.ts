import { NextResponse } from "next/server";
import {
  buildXlsxBuffer,
  XLSX_MIME,
  XLSX_TEMPLATE_SHEETS,
} from "@/modules/ingestion";
import { respondIngestion } from "@/modules/ingestion/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

export const GET = limitRoute(
  "GET /api/offers/import/xlsx",
  async function GET(request: Request) {
    return respondIngestion(async () => {
      const buffer = buildXlsxBuffer(XLSX_TEMPLATE_SHEETS);
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": XLSX_MIME,
          "Content-Disposition":
            'attachment; filename="catalogo-supplyhub-modelo.xlsx"',
          "X-Content-Type-Options": "nosniff",
        },
      });
    }, request);
  },
);
