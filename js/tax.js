// Netto annuo di un contratto a partire dal lordo: IRPEF, detrazioni e bonus per lavoro dipendente.
// Le regole cambiano ogni anno: si aggiunge una riga a TAX, il resto del codice non si tocca.
// Fonti: art. 13 TUIR; L. 207/2024 art. 1 c. 4-6 (somma e ulteriore detrazione); L. bilancio 2026 e 2027 (scaglioni).
export const TAX = {
  2026: { brackets: [[28000, 0.23], [50000, 0.33], [Infinity, 0.43]] },
  2027: { brackets: [[28000, 0.23], [55000, 0.33], [Infinity, 0.43]] }, // secondo scaglione esteso, solo per il 2027
};
// Anno di regole da usare: quello chiesto, o l'ultimo conosciuto (allora known è false).
export function taxYear(year) {
  const years = Object.keys(TAX).map(Number).sort((a, b) => a - b);
  const y = Math.max(years[0], Math.min(year, years.at(-1)));
  return { year: y, known: y === year };
}

const progressive = (x, brackets) => {
  let tax = 0, from = 0;
  for (const [to, rate] of brackets) { if (x > from) tax += (Math.min(x, to) - from) * rate; from = to; }
  return tax;
};

// Anno intero di lavoro dipendente a tempo indeterminato, senza altri redditi né carichi di famiglia.
// assimilated: tirocini e borse tassate (art. 50 TUIR), senza la somma e l'ulteriore detrazione della L. 207/2024.
export function employeeTax(taxable, year, assimilated = false) {
  const gross = progressive(taxable, TAX[year].brackets);
  let credit = taxable <= 15000 ? 1955 : taxable <= 28000 ? 1910 + 1190 * (28000 - taxable) / 13000 : taxable <= 50000 ? 1910 * (50000 - taxable) / 22000 : 0;
  if (taxable > 25000 && taxable <= 35000) credit += 65;
  if (taxable > 20000 && !assimilated) credit += taxable <= 32000 ? 1000 : Math.max(0, 1000 * (40000 - taxable) / 8000);
  let bonus = 0; // somme esentasse, aggiunte al netto
  if (taxable <= 20000 && !assimilated) bonus += taxable * (taxable <= 8500 ? 0.071 : taxable <= 15000 ? 0.053 : 0.048);
  if (taxable <= 15000 && gross > credit - 75) bonus += 1200;
  return { gross, credit: Math.min(credit, gross), due: Math.max(0, gross - credit), bonus };
}
