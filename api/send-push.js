// /api/send-push.js  —  versión definitiva
//
// Envía notificaciones push de forma confiable evitando el bug de OneSignal en
// el que el envío por segmento ("Subscribed Users") devuelve recipients: 0 por
// API aunque sí funcione desde el dashboard.
//
// Estrategia (en orden):
//   1) Si te pasan subscriptionIds, envía directo a ellos.
//   2) Pregunta a OneSignal la lista REAL de dispositivos suscritos y envía a
//      sus subscription IDs (include_subscription_ids). Esto siempre funciona.
//   3) Como último recurso, intenta el segmento clásico (sin target_channel).
//
// Variables de entorno en Vercel:
//   ONESIGNAL_APP_ID  = 6a0eb997-07a6-4de5-b4dd-98fc75a4a3ab
//   ONESIGNAL_API_KEY = REST API Key de esa app (os_v2_app_... o legacy)
//   ONESIGNAL_LEGACY_KEY = (opcional) Legacy REST API Key, solo si la key
//                          os_v2 no pudiera listar dispositivos.

const APP_ID = process.env.ONESIGNAL_APP_ID || "6a0eb997-07a6-4de5-b4dd-98fc75a4a3ab";
const API_KEY = process.env.ONESIGNAL_API_KEY;
const LEGACY_KEY = process.env.ONESIGNAL_LEGACY_KEY || "";
const SITE_URL = "https://coromisionerosdejesus.cl";

function authHeader(key) {
  return key.startsWith("os_v2_") ? `Key ${key}` : `Basic ${key}`;
}

// Pide a OneSignal la lista de subscriptions y devuelve los IDs realmente suscritos.
async function listarSuscritos() {
  return (await listarSuscritosDetalle()).map((x) => x.id);
}

// Igual que listarSuscritos pero devuelve también el external_id (id del integrante) de cada dispositivo.
async function listarSuscritosDetalle() {
  const ids = [];
  const limit = 300;
  const keysAProbar = LEGACY_KEY ? [LEGACY_KEY, API_KEY] : [API_KEY];

  for (const key of keysAProbar) {
    ids.length = 0;
    let offset = 0;
    let ok = true;
    for (let pagina = 0; pagina < 10; pagina++) {
      const r = await fetch(
        `https://onesignal.com/api/v1/players?app_id=${APP_ID}&limit=${limit}&offset=${offset}`,
        { headers: { Authorization: authHeader(key) } }
      );
      if (!r.ok) { ok = false; break; } // esta key no sirve para listar, probar la otra
      const data = await r.json();
      const players = data.players || [];
      for (const p of players) {
        if (!p.id) continue;
        const subscrito =
          typeof p.notification_types === "number"
            ? p.notification_types > 0
            : p.invalid_identifier === false;
        if (subscrito) ids.push({ id: p.id, ext: p.external_user_id || null });
      }
      if (players.length < limit) break;
      offset += limit;
    }
    if (ok) return ids; // logramos listar con esta key
  }
  throw new Error("No se pudo listar dispositivos con la(s) key(s) disponibles.");
}

async function enviar(payload) {
  const r = await fetch("https://api.onesignal.com/notifications", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: authHeader(API_KEY) },
    body: JSON.stringify(payload),
  });
  const data = await r.json().catch(() => ({}));
  // OneSignal ya NO devuelve "recipients": el envío quedó creado si la respuesta trae un id.
  // (Antes se miraba recipients, siempre daba 0 y el mismo aviso se reenviaba por cada plan de respaldo.)
  const creada = r.ok && !!(data && data.id);
  return { ok: r.ok, status: r.status, data, creada };
}

// Envía a una lista de dispositivos (en tandas). Devuelve si al menos una tanda quedó creada.
async function enviarADispositivos(base, ids) {
  let creada = false;
  let recipients = 0;
  let ultimo = null;
  for (let i = 0; i < ids.length; i += 1000) {
    const tanda = ids.slice(i, i + 1000);
    const r = await enviar({ ...base, target_channel: "push", include_subscription_ids: tanda });
    ultimo = r.data;
    if (r.creada) {
      creada = true;
      const malos = r.data?.errors?.invalid_player_ids;
      recipients += tanda.length - (Array.isArray(malos) ? malos.length : 0);
    }
  }
  return { creada, recipients, ultimo };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Método no permitido" });
  if (!API_KEY) return res.status(500).json({ ok: false, error: "Falta ONESIGNAL_API_KEY en Vercel." });

  try {
    const { title, body, url, subscriptionIds } = req.body || {};
    if (!title) return res.status(400).json({ ok: false, error: "Falta el título" });

    const destinoUrl = url ? (url.startsWith("http") ? url : `${SITE_URL}${url}`) : `${SITE_URL}/`;
    const base = {
      app_id: APP_ID,
      headings: { en: title, es: title },
      contents: { en: body || title, es: body || title },
      url: destinoUrl,
      // Diseño: logo del coro (navy) como ícono y silueta blanca en la barra de estado (Android)
      chrome_web_icon: `${SITE_URL}/push-icon.png`,
      firefox_icon: `${SITE_URL}/push-icon.png`,
      chrome_web_badge: `${SITE_URL}/push-badge.png`,
      priority: 10,
    };

    // REGLA: cada aviso sale UNA sola vez. Solo se prueba otro camino si OneSignal no creó el envío anterior.

    // 0) Integrantes concretos (external_id = id del integrante).
    const { externalIds, fallbackTodos } = req.body || {};
    if (Array.isArray(externalIds) && externalIds.length > 0) {
      const ids = [...new Set(externalIds.map(String))];
      const set = new Set(ids);
      let subs = null;
      let detalle = null;
      const cargarSubs = async () => {
        if (subs) return subs;
        try {
          subs = await listarSuscritosDetalle();
          detalle = { dispositivos_suscritos: subs.length, identificados_con_integrante: subs.filter((x) => x.ext).length, integrantes_a_avisar: ids.length };
        } catch (e) {
          subs = [];
          detalle = { error: String(e?.message || e) };
        }
        return subs;
      };

      // Aviso para todos: un solo envío a los dispositivos de esos integrantes y a los que aún no están identificados.
      if (fallbackTodos) {
        const destino = [...new Set((await cargarSubs()).filter((x) => !x.ext || set.has(String(x.ext))).map((x) => x.id))];
        if (destino.length > 0) {
          const r = await enviarADispositivos(base, destino);
          if (r.creada) return res.status(200).json({ ok: true, via: "dispositivos", recipients: r.recipients, onesignal: r.ultimo });
        }
      }

      let ultimo = null;
      let creada = false;
      for (let i = 0; i < ids.length; i += 1000) {
        const r = await enviar({ ...base, target_channel: "push", include_aliases: { external_id: ids.slice(i, i + 1000) } });
        ultimo = r.data;
        if (r.creada) creada = true;
      }
      if (creada) return res.status(200).json({ ok: true, via: "external_ids", recipients: null, onesignal: ultimo });

      // Plan B: dispositivos suscritos que pertenecen a esos integrantes.
      if (!fallbackTodos) {
        const destino = [...new Set((await cargarSubs()).filter((x) => x.ext && set.has(String(x.ext))).map((x) => x.id))];
        if (destino.length > 0) {
          const r = await enviarADispositivos(base, destino);
          if (r.creada) return res.status(200).json({ ok: true, via: "dispositivos_por_integrante", recipients: r.recipients, onesignal: r.ultimo });
          ultimo = r.ultimo;
        }
      } else {
        const seg = await enviar({ ...base, included_segments: ["Subscribed Users"] });
        if (seg.creada) return res.status(200).json({ ok: true, via: "segmento", recipients: null, id: seg.data.id });
      }
      return res.status(200).json({ ok: false, recipients: 0, detalle, onesignal: ultimo });
    }

    // 1) IDs explícitos (si los pasan).
    if (Array.isArray(subscriptionIds) && subscriptionIds.length > 0) {
      const r = await enviarADispositivos(base, [...new Set(subscriptionIds)]);
      return res.status(200).json({ ok: r.creada, via: "ids_explicitos", recipients: r.recipients, onesignal: r.ultimo });
    }

    // 2) Listar suscritos reales y enviar a sus IDs (camino confiable).
    let listaError = null;
    let todos = [];
    try {
      todos = [...new Set(await listarSuscritos())];
      if (!todos.length) listaError = { intento: "lista_suscritos", total_ids: 0, nota: "OneSignal no devolvió dispositivos suscritos." };
    } catch (e) {
      listaError = { intento: "lista_suscritos", error: String(e?.message || e) };
    }
    if (todos.length > 0) {
      const r = await enviarADispositivos(base, todos);
      if (r.creada) {
        return res.status(200).json({ ok: true, via: "lista_suscritos", recipients: r.recipients, id: r.ultimo?.id, total_dispositivos: todos.length });
      }
      listaError = { intento: "lista_suscritos", total_ids: todos.length, onesignal: r.ultimo };
    }

    // 3) Último recurso: segmento clásico SIN target_channel.
    const seg = await enviar({ ...base, included_segments: ["Subscribed Users"] });
    if (seg.creada) {
      return res.status(200).json({ ok: true, via: "segmento", recipients: null, id: seg.data.id });
    }

    return res.status(200).json({
      ok: false,
      error: "No se encontraron destinatarios. Revisa el detalle.",
      app_id: APP_ID,
      auth_usado: API_KEY.startsWith("os_v2_") ? "Key (nueva)" : "Basic (legacy)",
      detalle_lista: listaError,
      detalle_segmento: seg.data,
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
