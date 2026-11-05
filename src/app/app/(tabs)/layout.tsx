import { requireCourier } from "@/lib/courier";
import { courierAccount } from "@/lib/payments";
import { ensureChargesThrottled } from "@/lib/billing";
import { Splash } from "../Splash";
import { TabBar, type Tab } from "./TabBar";

export default async function TabsLayout({ children }: { children: React.ReactNode }) {
  const me = await requireCourier();
  await ensureChargesThrottled();
  const acc = await courierAccount(me.id);
  // Курьер с арендой видит свой байк и оплату; новичок — точки и каталог.
  const tabs: Tab[] = acc.contract
    ? [
        { href: "/app", label: "Байк", icon: "home" },
        { href: "/app/pay", label: "Оплата", icon: "pay", badge: acc.debt > 0 },
        { href: "/app/history", label: "История", icon: "history" },
        { href: "/app/profile", label: "Профиль", icon: "profile" },
      ]
    : [
        { href: "/app", label: "Точки", icon: "home" },
        { href: "/app/bikes", label: "Велосипеды", icon: "bikes" },
        { href: "/app/profile", label: "Профиль", icon: "profile" },
      ];
  return (
    <>
      <div className="m-page">{children}</div>
      <TabBar tabs={tabs} />
      <Splash />
    </>
  );
}
