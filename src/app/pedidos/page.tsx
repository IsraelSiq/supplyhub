import { OrdersPage } from "@/modules/orders/pages";
export const metadata = { title: "Meus pedidos · SupplyHub" };
export default function Page() {
  return <OrdersPage side="buyer" />;
}
