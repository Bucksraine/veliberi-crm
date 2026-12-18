export function formatContractNumber(number: number): string {
  return String(number).padStart(6, "0");
}

export function rentalNumber(contract: { number: number; rentalImport: { sourceNumber: string | null } | null }): string {
  if (!contract.rentalImport) return `№ ${formatContractNumber(contract.number)}`;
  return contract.rentalImport.sourceNumber ? `№ ${contract.rentalImport.sourceNumber}` : "Без номера";
}
