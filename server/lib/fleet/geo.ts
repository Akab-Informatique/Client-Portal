export type Zone = { id: string; name: string; lat: number; lon: number; radiusM: number };
type P = { lat: number; lon: number };

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineM(a: P, b: P): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const inZone = (p: P, z: Zone): boolean => haversineM(p, z) <= z.radiusM;
export const inAnyZone = (p: P, zs: Zone[]): boolean => zs.some((z) => inZone(p, z));
