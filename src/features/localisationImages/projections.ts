/** Map projections, all equal-area. Degrees in, unit plane coordinates out (y up). */
export type Projection = (longitude: number, latitude: number) => [x: number, y: number];

const RAD = Math.PI / 180;
const A1 = 1.340264;
const A2 = -0.081106;
const A3 = 0.000893;
const A4 = 0.003796;
const M = Math.sqrt(3) / 2;

/** Equal Earth (Šavrič, Patterson, Jenny, 2018). */
export const equalEarth: Projection = (longitude, latitude) => {
  const theta = Math.asin(M * Math.sin(latitude * RAD));
  const t2 = theta * theta;
  const t6 = t2 * t2 * t2;
  const x = (longitude * RAD * Math.cos(theta)) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)));
  const y = theta * (A1 + A2 * t2 + t6 * (A3 + A4 * t2));
  return [x, y];
};

/** Lambert azimuthal equal-area, centred on (`longitude0`, `latitude0`). */
export function lambertAzimuthal(longitude0: number, latitude0: number): Projection {
  const sinPhi0 = Math.sin(latitude0 * RAD);
  const cosPhi0 = Math.cos(latitude0 * RAD);
  return (longitude, latitude) => {
    const lambda = (longitude - longitude0) * RAD;
    const sinPhi = Math.sin(latitude * RAD);
    const cosPhi = Math.cos(latitude * RAD);
    const k = Math.sqrt(2 / (1 + sinPhi0 * sinPhi + cosPhi0 * cosPhi * Math.cos(lambda)));
    return [k * cosPhi * Math.sin(lambda), k * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * Math.cos(lambda))];
  };
}
