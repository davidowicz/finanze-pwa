// Riordino dei PDF messi a mano su Drive: decide se un file va spostato o rinominato.
// Regola prudente: un file già nella cartella giusta (anche in una sua sottocartella) non si sposta, e un nome
// che comincia già con una data non si tocca. Non si cancella mai niente.
import { isArchivedPayslip, isArchivedCertificate } from './payslip.js';

export const MANAGED = ['estratti conto', 'investimenti', 'buste paga', 'fondo pensione'];
const PAY = 'buste paga', INV = 'investimenti';
const DATED = /^(20\d\d\b|\d{2}-\d{2}-20\d\d)/;

// Posizione e versione del file: se non cambiano, un file lasciato dov'è non viene riletto a ogni sincronizzazione.
export const stamp = (f) => `${f.md5Checksum || f.modifiedTime}|${f.path.join('/')}|${f.name}`;

// Già letto in passato, ma forse fuori posto: vale la pena rileggerlo per capire dove va.
export function maybeMisplaced(f) {
  const [top] = f.path;
  if (!MANAGED.includes(top)) return true;
  if (top === INV) return f.path.length < 2;
  return top === PAY && (f.path.length < 2 || !(isArchivedPayslip(f.name) || isArchivedCertificate(f.name))); // sciolte, senza la cartella del datore
}

/**
 * @param {{name:string, path:string[]}} f  file su Drive, path relativo alla cartella principale
 * @param {{folder:string[], name:string, payslip?:object, certificate?:object}} target  destinazione calcolata dal contenuto
 * @returns {null | {move:boolean, rename:boolean}} null se va bene così
 */
export function sortPlan(f, target) {
  const top = target.folder[0];
  const inPlace = f.path[0] === top && (f.path.length >= Math.min(target.folder.length, 2));
  const nameOk = target.payslip ? isArchivedPayslip(f.name) : target.certificate ? isArchivedCertificate(f.name) : DATED.test(f.name);
  const undated = !DATED.test(target.name); // data non trovata nel documento: meglio tenere il nome originale
  const rename = !nameOk && (!!target.payslip || !undated);
  return inPlace && !rename ? null : { move: !inPlace, rename };
}
