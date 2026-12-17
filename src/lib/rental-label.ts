export function rentalNumber(contract: { number: number; rentalImport: { sourceNumber: string | null } | null }): string {
  if (!contract.rentalImport) return `№ ${contract.number}`;
  return contract.rentalImport.sourceNumber ? `№ ${contract.rentalImport.sourceNumber}` : "Без номера";
}
