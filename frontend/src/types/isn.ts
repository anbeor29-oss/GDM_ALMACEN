/** Lo que contesta `/nomina/isn`: las tasas del impuesto sobre nómina y lo que falta. */
export interface TasaIsn {
  id: string;
  /** Clave c_Estado del SAT: JAL, NLE, CMX… */
  estado: string;
  nombre: string;
  /** Porcentaje con dos decimales, como texto: '3.00'. */
  tasa: string;
  /** AAAA-MM-DD desde la que aplica, según la fecha de pago. */
  desde: string;
  excluye: string[];
  /** Es la que rige hoy en ese estado. */
  vigente: boolean;
  trabajadores: number;
}

export interface IsnConfig {
  estados: Array<{ clave: string; nombre: string }>;
  conceptos: Array<{ clave: string; nombre: string }>;
  tasas: TasaIsn[];
  /** Estados con trabajadores y sin tasa capturada. */
  sinTasa: Array<{ estado: string; nombre: string; trabajadores: number }>;
  /** Trabajadores sin entidad federativa en su expediente. */
  sinEstado: number;
  cuentas: { gasto: string | null; pasivo: string | null };
}
