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
// Suspendidos (ver «Suspendidos» en src/App.jsx): no se cuentan ni se les recuerda nada hasta que el admin los habilita.
// config "bloqueo_manual_<id>" = { activo } (los suspende el admin) + "suspendidos_auto" = { ids } (ausencias, convocatorias, renovación)
export async function leerSuspendidos(sb) {
  const out = new Set();
  const leer = (v) => {
    try {
      return (typeof v === "string" ? JSON.parse(v) : v) || {};
    } catch (e) {
      return {};
    }
  };
  const pre = "bloqueo_manual_";
  for (const r of (await sb(`config?select=key,value&key=like.${encodeURIComponent(pre)}*`)) || []) {
    if (r.key.startsWith(pre) && leer(r.value).activo) out.add(r.key.slice(pre.length));
  }
  const a = await sb("config?select=value&key=eq.suspendidos_auto&limit=1");
  ((a && a[0] && leer(a[0].value).ids) || []).forEach((id) => out.add(String(id)));
  return out;
}
