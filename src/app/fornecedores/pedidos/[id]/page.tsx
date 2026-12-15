import { OrdersPage } from "@/modules/orders/pages";
export const metadata = { title: "Resumo do pedido · SupplyHub" };
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <OrdersPage side="supplier" id={(await params).id} />;
}
