export const METODOS_CIERRE_LABELS = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  fiado: 'Fiado',
  sin_definir: 'Sin definir'
}

export const METODOS_CIERRE_ORDEN = [
  'efectivo',
  'transferencia',
  'tarjeta',
  'fiado',
  'sin_definir'
]

export const METODOS_PROVEEDOR_ORDEN = ['efectivo', 'transferencia']

export const fmtMoney = (n) =>
  `$${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function filaContador(raw, extra = {}) {
  if (!raw && !extra.label) return null
  const monto = raw?.monto == null || raw?.monto === '' ? null : Number(raw.monto)
  return {
    key: extra.key || raw?.key || extra.label,
    label: extra.label || raw?.label || '',
    monto: Number.isFinite(monto) ? monto : null,
    unidades:
      raw?.unidades == null || raw?.unidades === '' || !Number.isFinite(Number(raw.unidades))
        ? null
        : Number(raw.unidades),
    umbral: raw?.umbral != null ? Number(raw.umbral) : null,
    soloUnidades: Boolean(raw?.soloUnidades || extra.soloUnidades),
    frecuencia: raw?.frecuencia || extra.frecuencia || null
  }
}

/** Filas de contadores del último cierre. Acepta el formato nuevo y el de solo milanesas/cigarrillos. */
export function filasTotalesDia(totales) {
  if (!totales || typeof totales !== 'object') return []
  if (Array.isArray(totales.items) && totales.items.length) {
    return totales.items.map((item) => filaContador(item)).filter((item) => item?.label)
  }
  const out = []
  if (totales.cafe_maquina) {
    out.push(filaContador(totales.cafe_maquina, { key: 'cafe_maquina', label: 'Café máquina', soloUnidades: true }))
  }
  if (totales.milanesas) out.push(filaContador(totales.milanesas, { key: 'milanesas', label: 'Milanesas' }))
  if (totales.cigarrillos) out.push(filaContador(totales.cigarrillos, { key: 'cigarrillos', label: 'Cigarrillos' }))
  if (Array.isArray(totales.contadores)) {
    for (const c of totales.contadores) {
      out.push(filaContador(c, { key: c.key, label: c.label || c.titulo }))
    }
  }
  return out.filter(Boolean)
}

/** Contadores del dashboard guardados solo en el último cierre del día. */
export function totalesDiaCierre(cierre) {
  const detalle = parseDetalleMetodosCierre(cierre)
  const items = filasTotalesDia(detalle?.totales_dia)
  if (!items.length) return null
  const cafeRubro = detalle?.rubros?.cafe_maquina
  const patched = items.map((item) => {
    if (item.key !== 'cafe_maquina' || !item.soloUnidades) return item
    return {
      ...item,
      soloUnidades: false,
      monto: Number(cafeRubro?.total || 0),
      unidades: null,
      umbral: null
    }
  })
  return { items: patched }
}

/** Rubros que no están ya en los contadores del último cierre. */
export function rubrosFueraDeContadores(cierre) {
  const rubros = lineasRubrosCierre(cierre)
  const totales = totalesDiaCierre(cierre)
  if (!totales?.items?.length) return rubros
  const yaMostrados = new Set(totales.items.map((item) => item.key))
  return rubros.filter((rubro) => !yaMostrados.has(rubro.key))
}

export function ventasAnuladasCierre(cierre) {
  const detalle = parseDetalleMetodosCierre(cierre)
  const lista = detalle?.ventas_anuladas
  if (!Array.isArray(lista) || !lista.length) return null
  return lista
}

export function retirosEfectivoCierre(cierre) {
  const detalle = parseDetalleMetodosCierre(cierre)
  const r = detalle?.retiros_efectivo
  if (!r || typeof r !== 'object') return null
  const lista = Array.isArray(r.lista) ? r.lista : []
  const total = Number(r.total)
  const totalOk = Number.isFinite(total) ? total : lista.reduce((s, x) => s + Number(x.monto || 0), 0)
  if (!lista.length && totalOk <= 0) return null
  return { total: Math.round(totalOk * 100) / 100, lista }
}

export function parseDetalleMetodosCierre(cierre) {
  const raw = cierre?.detalle_metodos
  if (!raw) return null
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function esDetalleCierreV2(detalle) {
  return detalle && typeof detalle === 'object' && detalle.v === 2 && detalle.neto
}

/** Totales netos por método (compatible con cierres v1 y v2). */
export function lineasTotalesCierre(cierre) {
  const detalle = parseDetalleMetodosCierre(cierre)
  if (!detalle) return []

  const fuente = esDetalleCierreV2(detalle) ? detalle.neto : detalle

  return METODOS_CIERRE_ORDEN.map((key) => ({
    key,
    label: METODOS_CIERRE_LABELS[key] || key,
    total: Number(fuente[key]?.neto ?? fuente[key]?.total ?? 0),
    ventas: Number(fuente[key]?.ventas ?? 0),
    proveedores: Number(fuente[key]?.proveedores ?? 0)
  }))
}

export function seccionesDetalleCierreV2(detalle) {
  if (!esDetalleCierreV2(detalle)) return null

  const ventas = METODOS_CIERRE_ORDEN.map((key) => ({
    key,
    label: METODOS_CIERRE_LABELS[key],
    total: Number(detalle.ventas?.[key]?.total ?? 0),
    movimientos: Number(detalle.ventas?.[key]?.movimientos ?? 0)
  }))

  const proveedores = METODOS_PROVEEDOR_ORDEN.map((key) => ({
    key,
    label: METODOS_CIERRE_LABELS[key],
    total: Number(detalle.proveedores?.[key]?.total ?? 0),
    movimientos: Number(detalle.proveedores?.[key]?.movimientos ?? 0)
  }))

  const neto = METODOS_CIERRE_ORDEN.map((key) => ({
    key,
    label: METODOS_CIERRE_LABELS[key],
    ventas: Number(detalle.neto?.[key]?.ventas ?? 0),
    proveedores: Number(detalle.neto?.[key]?.proveedores ?? 0),
    neto: Number(detalle.neto?.[key]?.neto ?? detalle.neto?.[key]?.total ?? 0),
    movimientos: Number(detalle.neto?.[key]?.movimientos ?? 0)
  }))

  const totalVentas = ventas.reduce((s, x) => s + x.total, 0)
  const totalProveedores = proveedores.reduce((s, x) => s + x.total, 0)
  const totalNeto = neto.reduce((s, x) => s + x.neto, 0)

  return { ventas, proveedores, neto, totalVentas, totalProveedores, totalNeto }
}

export function claseMontoNeto(n) {
  const v = Number(n || 0)
  if (v < 0) return 'text-red-600 dark:text-red-300'
  if (v > 0) return 'text-emerald-700 dark:text-emerald-300'
  return 'text-gray-900 dark:text-slate-100'
}

/** Rubros discriminados (milanesas unificadas como en el dashboard). */
const KEYS_MILANESAS_UNIFICADAS = ['milanesas', 'sandwich_milanesas', 'rollitos_jamon_queso']
const ORDEN_RUBROS_RESTO = ['cigarrillos', 'cafe_maquina', 'electronica', 'pedidos_ya']

export const SUBTITULO_RUBROS_CIERRE =
  'Milanesas (incluye sandwich y rollitos), cigarrillos, café máquina, electrónica, Pedidos Ya y las categorías agregadas al dashboard'

export function extraRubroCierre(r) {
  if (!r || r.key !== 'pedidos_ya') return ''
  const ef = Number(r.efectivo || 0)
  const tr = Number(r.transferencia || 0)
  if (ef <= 0 && tr <= 0) return ''
  return `Efectivo ${fmtMoney(ef)} · Transf. ${fmtMoney(tr)}`
}

export function lineasRubrosCierre(cierre) {
  const detalle = parseDetalleMetodosCierre(cierre)
  const rubros = detalle?.rubros
  if (!rubros || typeof rubros !== 'object') return []

  const tomar = (key) => {
    const r = rubros[key]
    if (!r || typeof r !== 'object') return null
    return {
      key,
      label: r.label || key,
      total: Number(r.total ?? 0),
      movimientos: Number(r.movimientos ?? 0),
      unidades: Number(r.unidades ?? 0),
      efectivo: r.efectivo != null ? Number(r.efectivo) : null,
      transferencia: r.transferencia != null ? Number(r.transferencia) : null
    }
  }

  const milanesasParts = KEYS_MILANESAS_UNIFICADAS.map(tomar).filter(Boolean)
  const out = []

  if (milanesasParts.length > 0) {
    out.push({
      key: 'milanesas',
      label: 'MILANESAS',
      total: milanesasParts.reduce((s, r) => s + r.total, 0),
      movimientos: milanesasParts.reduce((s, r) => s + r.movimientos, 0),
      unidades: milanesasParts.reduce((s, r) => s + r.unidades, 0)
    })
  }

  for (const key of ORDEN_RUBROS_RESTO) {
    const r = tomar(key)
    if (r) out.push(r)
  }

  const conocidos = new Set([...KEYS_MILANESAS_UNIFICADAS, ...ORDEN_RUBROS_RESTO])
  const extras = Object.keys(rubros)
    .filter((key) => !conocidos.has(key))
    .sort((a, b) => {
      const na = a.startsWith('contador_') ? Number(a.slice(10)) : Number.NaN
      const nb = b.startsWith('contador_') ? Number(b.slice(10)) : Number.NaN
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb
      return a.localeCompare(b)
    })
  for (const key of extras) {
    const r = tomar(key)
    if (r) out.push(r)
  }

  return out
}

export function formatFechaHoraCaja(raw) {
  if (!raw) return null
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export function formatAperturaCajaHora(aperturaCaja) {
  return formatFechaHoraCaja(aperturaCaja?.apertura_at ?? aperturaCaja?.created_at)
}

/** Cambios de apertura (respecto del fondo anterior) y de cierre (respecto de la apertura). */
export function detalleModificacionesCaja(ap) {
  if (!ap || typeof ap !== 'object') return []
  const lineas = []
  const sugerido = Number(ap.monto_sugerido)
  const apertura = Number(ap.monto_apertura)
  const fondo = Number(ap.fondo_siguiente)
  const aperturaModificada =
    ap.apertura_modificada === true ||
    (Number.isFinite(sugerido) &&
      Number.isFinite(apertura) &&
      Math.abs(sugerido - apertura) > 0.009)
  if (aperturaModificada && Number.isFinite(sugerido) && Number.isFinite(apertura)) {
    lineas.push({
      tipo: 'apertura',
      anterior: sugerido,
      nuevo: apertura,
      diferencia: Math.round((apertura - sugerido) * 100) / 100,
      quien: ap.registrado_por || null
    })
  }
  const diffCierre =
    ap.diferencia_fondo != null && Number.isFinite(Number(ap.diferencia_fondo))
      ? Number(ap.diferencia_fondo)
      : Number.isFinite(apertura) && Number.isFinite(fondo)
        ? Math.round((apertura - fondo) * 100) / 100
        : 0
  const cierreModificado =
    ap.cierre_modificado === true || (Number.isFinite(diffCierre) && Math.abs(diffCierre) > 0.009)
  if (cierreModificado && Number.isFinite(fondo) && Number.isFinite(apertura)) {
    lineas.push({
      tipo: 'cierre',
      anterior: apertura,
      nuevo: fondo,
      diferencia: diffCierre,
      quien: ap.cerrado_por || null
    })
  }
  return lineas
}

/** Inicio de caja y fondo dejado al cerrar (si están guardados en el detalle). */
export function datosAperturaCierre(cierre) {
  const detalle = parseDetalleMetodosCierre(cierre)
  const ap = detalle?.apertura_caja
  if (!ap || typeof ap !== 'object') return null
  const montoApertura = Number(ap.monto_apertura)
  const fondoSiguiente = Number(ap.fondo_siguiente)
  if (!Number.isFinite(montoApertura) && !Number.isFinite(fondoSiguiente)) return null
  const diferencia =
    ap.diferencia_fondo != null && Number.isFinite(Number(ap.diferencia_fondo))
      ? Number(ap.diferencia_fondo)
      : Number.isFinite(montoApertura) && Number.isFinite(fondoSiguiente)
        ? Math.round((montoApertura - fondoSiguiente) * 100) / 100
        : null
  return {
    montoApertura: Number.isFinite(montoApertura) ? montoApertura : null,
    fondoSiguiente: Number.isFinite(fondoSiguiente) ? fondoSiguiente : null,
    diferencia,
    registradoPor: ap.registrado_por || null,
    aperturaAt: ap.apertura_at ?? ap.created_at ?? null,
    aperturaHora: formatAperturaCajaHora(ap),
    modificaciones: detalleModificacionesCaja(ap)
  }
}
