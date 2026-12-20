// Fecha en que fue tomada cada foto de la galería.
// Se guarda en la columna "orden" (segundos desde 1970, hora local de la cámara),
// así no hace falta agregar columnas. Los valores chicos son el orden manual antiguo.
const MINIMO = 631152000; // 1990-01-01
const MAXIMO = 2147483647;

export function tieneFechaToma(f) {
  return Number(f && f.orden) >= MINIMO;
}

// Segundos con los que se ordena: fecha de la toma o, si no se conoce, la de subida
export function segundosFoto(f) {
  if (tieneFechaToma(f)) return Number(f.orden);
  const t = new Date((f && f.created_at) || 0).getTime();
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
}

// Más nuevas primero
export function ordenarPorFecha(fotos) {
  return [...(fotos || [])].sort((a, b) => segundosFoto(b) - segundosFoto(a));
}

export function textoFecha(seg) {
  return new Date(seg * 1000).toLocaleDateString("es-CL", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function segAInput(seg) {
  return Number(seg) >= MINIMO
    ? new Date(Number(seg) * 1000).toISOString().slice(0, 10)
    : "";
}

// Conserva la hora original si el día no cambió
export function inputASeg(valor, anterior) {
  if (!valor) return 0;
  if (valor === segAInput(anterior)) return Number(anterior);
  return validar(Date.parse(`${valor}T12:00:00Z`) / 1000) || 0;
}

function validar(seg) {
  const manana = Date.now() / 1000 + 86400;
  return Number.isFinite(seg) && seg >= MINIMO && seg <= Math.min(MAXIMO, manana)
    ? Math.floor(seg)
    : null;
}

function leerTiff(v, base) {
  const orden = v.getUint16(base);
  if (orden !== 0x4949 && orden !== 0x4d4d) return null;
  const le = orden === 0x4949;
  if (v.getUint16(base + 2, le) !== 42) return null;
  const ifd = (pos) => {
    const r = {};
    const n = v.getUint16(pos, le);
    for (let i = 0; i < n; i++) {
      const p = pos + 2 + i * 12;
      r[v.getUint16(p, le)] = p;
    }
    return r;
  };
  const fecha = (p) => {
    if (!p) return null;
    const ini = base + v.getUint32(p + 8, le);
    let s = "";
    for (let i = 0; i < 19; i++) s += String.fromCharCode(v.getUint8(ini + i));
    const m = s.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/);
    return m
      ? validar(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000)
      : null;
  };
  const raiz = ifd(base + v.getUint32(base + 4, le));
  if (raiz[0x8769]) {
    const ex = ifd(base + v.getUint32(raiz[0x8769] + 8, le));
    // DateTimeOriginal (toma) y DateTimeDigitized. DateTime a secas es la de edición: no sirve
    return fecha(ex[0x9003]) || fecha(ex[0x9004]);
  }
  return null;
}

// Busca el bloque EXIF (JPG, HEIC, PNG o WebP) y devuelve los segundos, o null
export function fechaDesdeBytes(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i + 14 < bytes.length; i++) {
    if (bytes[i] !== 0x45 && bytes[i] !== 0x65) continue;
    const t = String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
    if (t.toLowerCase() !== "exif") continue;
    for (const salto of [6, 4, 8, 14]) {
      try {
        const f = leerTiff(v, i + salto);
        if (f) return f;
      } catch (e) {}
    }
  }
  return null;
}

// Nombres como IMG-20261214-WA0012.jpg (WhatsApp) o PXL_20261214_2012...jpg
export function fechaDesdeNombre(nombre) {
  const m = String(nombre || "").match(
    /(?:^|\D)(20\d\d)[-_]?(0[1-9]|1[0-2])[-_]?(0[1-9]|[12]\d|3[01])(?:\D|$)/
  );
  return m ? validar(Date.UTC(+m[1], m[2] - 1, +m[3], 12) / 1000) : null;
}

export async function fechaDeArchivo(file) {
  try {
    const f = fechaDesdeBytes(new Uint8Array(await file.arrayBuffer()));
    if (f) return f;
  } catch (e) {}
  return fechaDesdeNombre(file.name);
}

// Lanza error si la foto no se pudo leer; null si se leyó y no trae fecha
export async function fechaDeUrl(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("No se pudo leer la foto");
  return (
    fechaDesdeBytes(new Uint8Array(await r.arrayBuffer())) ||
    fechaDesdeNombre(String(url).split("?")[0].split("/").pop())
  );
}
