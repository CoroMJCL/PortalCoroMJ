// /api/credencial?c=<código>
//
// Verifica una credencial escaneada (QR → https://coromisionerosdejesus.cl/?c=<código>).
// Público, sin login: solo entrega lo mismo que ya va impreso en la credencial (nombre, cuerda y foto)
// y únicamente si quien escanea tiene el código. Si ya no es integrante no entrega ningún dato.
// Códigos: config "credencial_codigo_<idIntegrante>" = { c: "<código>" }
import { SB_URL, SB_KEY } from "./recordatorio-checkin.js";

const H = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` };
async function sb(path) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: H });
  if (!r.ok) throw new Error(`Supabase ${r.status}`);
  return r.json();
}
const leer = (v) => {
  try {
    return (typeof v === "string" ? JSON.parse(v) : v) || {};
  } catch (e) {
    return {};
  }
};
async function config(key) {
  const f = await sb(`config?select=value&key=eq.${encodeURIComponent(key)}&limit=1`);
  return f[0] ? leer(f[0].value) : null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const c = String((req.query && req.query.c) || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(c)) return res.status(200).json({ ok: true, estado: "desconocida" });
  try {
    const pre = "credencial_codigo_";
    const filas = await sb(`config?select=key,value&key=like.${encodeURIComponent(pre)}*`);
    const fila = filas.find((x) => x.key.startsWith(pre) && leer(x.value).c === c);
    if (!fila) return res.status(200).json({ ok: true, estado: "desconocida" });
    const id = fila.key.slice(pre.length);
    const m = (await sb(`integrantes?select=id,nombre,cuerda,cuerda_vocal,cargo,genero,activo,acceso&id=eq.${encodeURIComponent(id)}&limit=1`))[0];
    let vigente = !!m && m.activo !== false && (m.acceso || "aprobado") === "aprobado" && !!(m.cuerda || "").trim();
    // Quien contestó «No renuevo» deja de ser integrante el 1 de enero de ese año (salvo que el director lo habilite)
    if (vigente && m.cuerda !== "Admin") {
      const anio = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric" }).format(new Date());
      const [r, d] = await Promise.all([config(`renov_${anio}_${id}`), config(`renov_desbloqueo_${anio}_${id}`)]);
      if (r && r.r === "no" && !d) vigente = false;
    }
    if (!vigente) return res.status(200).json({ ok: true, estado: "no_vigente" });
    const f = await config(`credencial_foto_${id}`);
    return res.status(200).json({
      ok: true,
      estado: "vigente",
      integrante: { nombre: m.nombre, cuerda: m.cuerda, cuerda_vocal: m.cuerda_vocal, cargo: m.cargo, genero: m.genero },
      foto: (f && f.url) || "",
    });
  } catch (e) {
    return res.status(500).json({ ok: false });
  }
}
