import { Sidebar } from "@/components/Sidebar";
import { requireSession } from "@/lib/auth";
import { ensureChargesThrottled } from "@/lib/billing";

// Все экраны CRM читают живые данные из БД — без статического кеша.
export const dynamic = "force-dynamic";

export default async function CrmLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  // Если воркер не запущен, начисления всё равно появятся вовремя.
  await ensureChargesThrottled();
  return (
    <div className="app">
      <Sidebar userName={session.name || "Администратор"} />
      {children}
    </div>
  );
}
