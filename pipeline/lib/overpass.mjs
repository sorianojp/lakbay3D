/** Run one Overpass query, retrying when the public server is busy */
export async function overpass(name, ql) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'User-Agent': 'city-data-pipeline/1.0' },
      body: new URLSearchParams({ data: `[out:json][timeout:50];${ql}` }),
      signal: AbortSignal.timeout(55_000),
    });
    if (res.ok) {
      const json = await res.json();
      // Overpass reports timeouts inside a successful response, which would leave a partial snapshot
      if (json.remark) throw new Error(`${name}: ${json.remark}`);
      return json;
    }
    if (attempt === 3 || ![429, 504].includes(res.status)) throw new Error(`${name}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, attempt * 5000));
  }
}
