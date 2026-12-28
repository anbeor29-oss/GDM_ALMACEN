import { anioUmaVigente } from './uma';

describe('anioUmaVigente — la UMA rige desde el 1 de febrero', () => {
  it('en enero manda la del año anterior', () => {
    expect(anioUmaVigente('2027-01-15')).toBe(2026);
    expect(anioUmaVigente('2027-01-31')).toBe(2026);
  });
  it('desde el 1 de febrero, la del año', () => {
    expect(anioUmaVigente('2027-02-01')).toBe(2027);
    expect(anioUmaVigente('2026-12-28')).toBe(2026);
  });
  it('la primera UMA rigió desde el 28/01/2016 (decreto DOF 27/01/2016)', () => {
    expect(anioUmaVigente('2016-01-28')).toBe(2016);
    expect(anioUmaVigente('2017-01-31')).toBe(2016);
    expect(() => anioUmaVigente('2016-01-27')).toThrow(/no existía la UMA/);
  });
  it('acepta fecha con hora y rechaza basura', () => {
    expect(anioUmaVigente('2020-02-01T00:00:00')).toBe(2020);
    expect(() => anioUmaVigente('mañana')).toThrow(/Fecha inválida/);
  });
});
