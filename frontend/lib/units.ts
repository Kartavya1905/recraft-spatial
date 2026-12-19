/** Unit conversion. Backend contracts are centimetres; three.js / WebXR scenes are metres. */
export const CM_PER_M = 100;

export function cmToM(cm: number): number {
  if (!Number.isFinite(cm)) throw new RangeError("cmToM expects a finite number");
  return cm / CM_PER_M;
}

export function mToCm(m: number): number {
  if (!Number.isFinite(m)) throw new RangeError("mToCm expects a finite number");
  return m * CM_PER_M;
}

export const fmtCm = (cm: number) => `${(Math.round(cm * 10) / 10).toFixed(1)} cm`;
