import { useEffect, useRef, useState } from "react";

// Ordenar filas de una lista: arrastrando la manilla ≡ o escribiendo el número de posición.
// La fila (tr o div) debe llevar el atributo data-orden-fila y ser hermana de las demás filas.

export function mjMoverEnLista(lista, de, a) {
  if (de === a || de < 0 || a < 0 || de >= lista.length || a >= lista.length) return lista;
  const c = [...lista];
  const [x] = c.splice(de, 1);
  c.splice(a, 0, x);
  return c;
}

const filasDe = (fila) => [...fila.parentElement.children].filter((x) => x.hasAttribute("data-orden-fila"));

// Lo que realmente se desplaza: un contenedor con scroll vertical o la página completa
function contenedorScroll(el) {
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 24) return p;
  }
  return document.scrollingElement || document.documentElement;
}

export function MJOrdenAyuda({ style }) {
  return (
    <div style={{ fontSize: 12.5, color: "#64748b", lineHeight: 1.4, marginBottom: 8, ...style }}>
      Para ordenar: arrastra <b style={{ color: "#1e3a5f" }}>≡</b> o toca el número y escribe la nueva posición.
    </div>
  );
}

export function MJOrdenFila({ i, total, onMover }) {
  const [txt, setTxt] = useState(null); // null = no se está escribiendo
  const caja = useRef(null);
  const cancelar = useRef(false);
  const limpiar = useRef(null);
  useEffect(() => () => limpiar.current && limpiar.current(), []);

  function mover(a) {
    if (a === i) return;
    const padre = caja.current.closest("[data-orden-fila]").parentElement;
    onMover(i, a);
    // Destaca un momento la fila en su nuevo lugar
    setTimeout(() => {
      const f = [...padre.children].filter((x) => x.hasAttribute("data-orden-fila"))[a];
      if (!f) return;
      try {
        f.scrollIntoView({ block: "nearest", behavior: "smooth" });
        f.animate([{ backgroundColor: "#cfe0f5" }, { backgroundColor: "#cfe0f5", offset: 0.5 }, {}], { duration: 1300 });
      } catch (e) {}
    }, 60);
  }

  function confirmar() {
    const n = parseInt(txt, 10);
    setTxt(null);
    if (cancelar.current) {
      cancelar.current = false;
      return;
    }
    if (n >= 1) mover(Math.min(n, total) - 1);
  }

  function iniciar(e) {
    if (total < 2 || limpiar.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    const activo = document.activeElement;
    if (activo && activo.blur) activo.blur();
    // Había un número a medio escribir: soltar el campo ya reordena, no se arrastra encima de ese cambio
    if (activo && activo.dataset && activo.dataset.pos && activo.value !== activo.dataset.pos) return;
    const id = e.pointerId;
    const manilla = e.currentTarget;
    const fila = manilla.closest("[data-orden-fila]");
    const filas = filasDe(fila);
    const sc = contenedorScroll(fila);
    const y0 = e.clientY + sc.scrollTop;
    // Posiciones medidas al empezar, sumando lo ya desplazado
    const pos = filas.map((f) => {
      const r = f.getBoundingClientRect();
      return { top: r.top + sc.scrollTop, alto: r.height };
    });
    const alto = pos[i].alto;
    let y = e.clientY;
    let destino = i;
    let raf = 0;
    try {
      manilla.setPointerCapture(id);
    } catch (er) {}
    filas.forEach((f) => (f.style.transition = f === fila ? "none" : "transform .16s ease"));
    fila.style.position = "relative";
    fila.style.zIndex = "5";
    fila.style.outline = "2px solid #1e3a5f";
    fila.style.opacity = "0.93";
    if (navigator.vibrate) {
      try {
        navigator.vibrate(12);
      } catch (er) {}
    }

    const pintar = () => {
      const dy = y + sc.scrollTop - y0;
      fila.style.transform = `translateY(${dy}px)`;
      const arriba = pos[i].top + dy;
      const abajo = arriba + alto;
      let d = i;
      for (let k = i + 1; k < pos.length; k++) if (abajo > pos[k].top + pos[k].alto / 2) d = k;
      for (let k = i - 1; k >= 0; k--) if (arriba < pos[k].top + pos[k].alto / 2) d = k;
      destino = d;
      filas.forEach((f, k) => {
        if (k === i) return;
        const t = k > i && k <= d ? -alto : k < i && k >= d ? alto : 0;
        f.style.transform = t ? `translateY(${t}px)` : "";
      });
    };
    // Cerca del borde de la pantalla, la página avanza sola
    const paso = () => {
      const m = 90;
      const v = y < m ? -(m - y) / 6 : y > window.innerHeight - m ? (y - window.innerHeight + m) / 6 : 0;
      if (v) sc.scrollBy({ top: v, behavior: "instant" });
      pintar();
      raf = requestAnimationFrame(paso);
    };
    const alMover = (ev) => {
      if (ev.pointerId === id) y = ev.clientY;
    };
    const fin = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", alMover);
      window.removeEventListener("pointerup", alSoltar);
      window.removeEventListener("pointercancel", alCancelar);
      filas.forEach((f) => {
        f.style.transition = "none";
        f.style.transform = "";
      });
      fila.style.position = fila.style.zIndex = fila.style.outline = fila.style.opacity = "";
      limpiar.current = null;
    };
    const alSoltar = (ev) => {
      if (ev.pointerId !== id) return;
      y = ev.clientY;
      pintar();
      fin();
      mover(destino);
    };
    const alCancelar = (ev) => {
      if (ev.pointerId === id) fin();
    };
    limpiar.current = fin;
    window.addEventListener("pointermove", alMover);
    window.addEventListener("pointerup", alSoltar);
    window.addEventListener("pointercancel", alCancelar);
    raf = requestAnimationFrame(paso);
  }

  const base = { height: 44, boxSizing: "border-box", borderRadius: 10, color: "#1e3a5f", fontWeight: 800, padding: 0, flexShrink: 0 };
  return (
    <div ref={caja} style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
      <button
        type="button"
        onPointerDown={iniciar}
        onContextMenu={(e) => e.preventDefault()}
        disabled={total < 2}
        aria-label={`Arrastrar para mover el canto ${i + 1}`}
        title="Arrastra para mover"
        style={{ ...base, width: 40, border: "none", background: "#eaf0f8", fontSize: 22, lineHeight: 1, cursor: "grab", touchAction: "none", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none", opacity: total < 2 ? 0.35 : 1 }}
      >
        ≡
      </button>
      <input
        value={txt === null ? String(i + 1) : txt}
        data-pos={String(i + 1)}
        inputMode="numeric"
        enterKeyHint="done"
        autoComplete="off"
        aria-label={`Posición del canto ${i + 1} de ${total}`}
        title="Escribe la nueva posición"
        onFocus={(e) => {
          setTxt(String(i + 1));
          const el = e.target;
          setTimeout(() => el.select(), 0);
        }}
        onChange={(e) => setTxt(e.target.value.replace(/\D/g, "").slice(0, 3))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            cancelar.current = true;
            e.currentTarget.blur();
          }
        }}
        onBlur={confirmar}
        style={{ ...base, width: 42, border: "1px solid #c9d4e3", background: "#fff", fontSize: 16, textAlign: "center", outlineColor: "#1e3a5f" }}
      />
    </div>
  );
}
