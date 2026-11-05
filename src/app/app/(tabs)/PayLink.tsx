import Link from "next/link";

/** Кнопка-ссылка на экран оплаты. */
export function PayLink({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <Link href="/app/pay" className={className}>
      {children}
    </Link>
  );
}
