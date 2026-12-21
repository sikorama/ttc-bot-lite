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
