import { OrdersPage } from "@/modules/orders/pages";
export const metadata = { title: "Pedidos recebidos · SupplyHub" };
export default function Page() {
  return <OrdersPage side="supplier" />;
}
