// /api/credencial?c=<código>
//
// Verifica una credencial escaneada (QR → https://coromisionerosdejesus.cl/?c=<código>).
// Público, sin login: entrega lo que va impreso en la credencial (nombre, cuerda y foto), el lugar de
// servicio y el RUT completo (el coro lo necesita para acreditarse ante autoridades).
// El correo solo sale si la propia persona lo autorizó (config "credencial_datos_<id>" = { ok: true, en }). Si ya no es integrante no entrega ningún dato.
// Códigos: config "credencial_codigo_<idIntegrante>" = { c: "<código>" }
import { SB_URL, SB_KEY } from "./recordatorio-checkin.js";
import { leerSuspendidos } from "./_pausas.js";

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

// "12345678-5" → "12.345.678-5"
function rutFmt(rut) {
  const x = String(rut || "").replace(/[^0-9kK]/g, "").toUpperCase();
  return x.length < 7 ? "" : `${x.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-${x.slice(-1)}`;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const c = String((req.query && req.query.c) || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(c)) return res.status(200).json({ ok: true, estado: "desconocida" });
  try {
    const pre = "credencial_codigo_";
    const filas = await sb(`config?select=key,value&key=like.${encodeURIComponent(pre)}*`);
    const fila = filas.find((x) => x.key.startsWith(pre) && leer(x.value).c === c);
    if (!fila) {
      // Credencial de apoyo (no integrantes), creada por el director: config "apoyo_cred_<código>" = { n, r: [cargos] } o { baja: true }
      const a = await config(`apoyo_cred_${c}`);
      if (!a || !a.n) return res.status(200).json({ ok: true, estado: "desconocida" });
      if (a.baja) return res.status(200).json({ ok: true, estado: "apoyo_no_vigente" });
      return res.status(200).json({ ok: true, estado: "apoyo", nombre: a.n, cargos: Array.isArray(a.r) ? a.r : [], codigo: c });
    }
    const id = fila.key.slice(pre.length);
    const m = (await sb(`integrantes?select=id,nombre,cuerda,cuerda_vocal,cargo,genero,rut,email,activo,acceso&id=eq.${encodeURIComponent(id)}&limit=1`))[0];
    let vigente = !!m && m.activo !== false && (m.acceso || "aprobado") === "aprobado" && !!(m.cuerda || "").trim();
    // Quien contestó «No renuevo» deja de ser integrante el 1 de enero de ese año (salvo que el director lo habilite)
    const anio = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric" }).format(new Date()));
    // Suspendido: sale como Ex Integrante hasta que el director lo habilite
    if (vigente && m.cuerda !== "Admin" && (await leerSuspendidos(sb)).has(String(id))) vigente = false;
    let hasta = 0; // último año para el que renovó su servicio
    if (vigente && m.cuerda !== "Admin") {
      const [r, d] = await Promise.all([config(`renov_${anio}_${id}`), config(`renov_desbloqueo_${anio}_${id}`)]);
      if (r && r.r === "no" && !d) vigente = false;
      if (r && r.r === "si") hasta = anio;
    }
    if (!vigente) return res.status(200).json({ ok: true, estado: "no_vigente" });
    const [f, aut, serv] = await Promise.all([config(`credencial_foto_${id}`), config(`credencial_datos_${id}`), config("credencial_servicio")]);
    const sig = await config(m.cuerda === "Admin" ? `renov_campana_${anio + 1}` : `renov_${anio + 1}_${id}`);
    if (sig && (m.cuerda === "Admin" || sig.r === "si")) hasta = anio + 1;
    return res.status(200).json({
      ok: true,
      estado: "vigente",
      integrante: { nombre: m.nombre, cuerda: m.cuerda, cuerda_vocal: m.cuerda_vocal, cargo: m.cargo, genero: m.genero },
      codigo: c,
      hasta,
      foto: (f && f.url) || "",
      rut: rutFmt(m.rut),
      correo: aut && aut.ok ? m.email || "" : "",
      servicio: (serv && serv.lugar) || "Capilla Sagrada Familia, Maipú",
    });
  } catch (e) {
    return res.status(500).json({ ok: false });
  }
}
