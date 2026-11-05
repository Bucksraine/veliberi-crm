import { Check } from "lucide-react";

/** Логотип платёжной системы на карте. */
export function BrandMark({ brand }: { brand: string }) {
  if (brand === "mastercard")
    return (
      <span className="m-mc" aria-label="Mastercard">
        <i />
        <i />
      </span>
    );
  return <span className="m-brand">{brand === "mir" ? "МИР" : "VISA"}</span>;
}

/** Банковская карта в кошельке — как пластик: система, маска номера, срок. */
export function CardFace({ brand, last4, expMonth, expYear, isDefault, selected }: {
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  isDefault?: boolean;
  selected?: boolean;
}) {
  return (
    <>
      <span className="top">
        <span>{isDefault ? "Основная" : "Карта"}</span>
        {!selected && <BrandMark brand={brand} />}
      </span>
      {selected && (
        <span className="tick">
          <Check size={15} strokeWidth={3} aria-hidden />
        </span>
      )}
      <span>
        <span className="num" style={{ display: "block" }}>•••• {last4}</span>
        <span className="exp">
          {String(expMonth).padStart(2, "0")}/{String(expYear).slice(-2)}
        </span>
      </span>
    </>
  );
}
