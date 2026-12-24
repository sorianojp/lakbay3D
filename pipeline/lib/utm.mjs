/** WGS84 longitude/latitude to UTM meters (Karney/Krüger series, accurate to well under a millimeter in-zone) */
export function toUtm(lng, lat, zone) {
  const a = 6378137;
  const f = 1 / 298.257223563;
  const n = f / (2 - f);
  const A = (a / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
  const alpha = [n / 2 - (2 * n ** 2) / 3 + (5 * n ** 3) / 16, (13 * n ** 2) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240];
  const phi = (lat * Math.PI) / 180;
  const dl = ((lng - (zone * 6 - 183)) * Math.PI) / 180;
  const e = Math.sqrt(f * (2 - f));
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - e * Math.atanh(e * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(dl));
  const eta = Math.atanh(Math.sin(dl) / Math.hypot(1, t));
  let x = eta;
  let y = xi;
  alpha.forEach((c, i) => {
    const k = 2 * (i + 1);
    x += c * Math.cos(k * xi) * Math.sinh(k * eta);
    y += c * Math.sin(k * xi) * Math.cosh(k * eta);
  });
  return [500000 + 0.9996 * A * x, (lat < 0 ? 1e7 : 0) + 0.9996 * A * y];
}
