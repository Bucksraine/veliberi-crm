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
      <Sidebar userName={session.name || "Администратор"} reducedRelease={process.env.CRM_REDUCED_RELEASE === "1"} />
      {process.env.CRM_EPHEMERAL_PREVIEW === "1" && <div role="note" className="preview-warning">Тестовый контур. Данные могут быть потеряны при перезапуске. Используйте только вымышленные ФИО и паспортные данные.</div>}
      {children}
    </div>
  );
}
