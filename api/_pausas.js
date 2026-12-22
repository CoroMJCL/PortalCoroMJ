// Integrantes en pausa (config "pausa_<id>", ver módulo Integrantes): no se les marca ausentes ni se les recuerda nada.
// El guion bajo del nombre evita que Vercel lo publique como función.
export async function leerPausas(sb) {
  const out = {};
  try {
    for (const r of (await sb(`config?select=key,value&key=like.${encodeURIComponent("pausa_")}*`)) || []) {
      if (!r.key.startsWith("pausa_")) continue;
      try {
        out[r.key.slice("pausa_".length)] = typeof r.value === "string" ? JSON.parse(r.value) : r.value;
      } catch (e) {}
    }
  } catch (e) {}
  return out;
}
export function pausadoEn(pausas, id, fecha) {
  const p = pausas[String(id)];
  if (!p) return false;
  return (!!p.desde && fecha >= p.desde) || (p.hist || []).some((h) => fecha >= h.desde && fecha < h.hasta);
}
