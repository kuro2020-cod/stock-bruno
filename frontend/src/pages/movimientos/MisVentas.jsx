import { Fragment, useEffect, useMemo, useState } from 'react'
import { ShoppingBag, Search, ChevronDown } from 'lucide-react'
import { movimientosAPI, ventasAPI } from '../../services/api'
import { parsePagosDesglose } from '../../utils/movimientosPromo'
import { hoyLocalISO } from '../../utils/fechas'

const hoyISO = hoyLocalISO

const fmtMoney = (n) =>
  `$${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const fmtDate = (d) => {
  const x = new Date(d)
  if (Number.isNaN(x.getTime())) return '-'
  return x.toLocaleString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

const precioVentaMov = (m) => {
  if (m.tipo !== 'salida') return null
  const n = Number(m.precio_unitario)
  return Number.isFinite(n) ? n : null
}

const importeSalida = (m) => {
  if (m._esPromoAgrupada && m._importePromo != null) return Number(m._importePromo)
  const p = precioVentaMov(m)
  if (p == null) return null
  const q = Number(m.cantidad)
  if (!Number.isFinite(q)) return null
  return q * p
}

/** Incluye líneas mixtas que tengan ese medio en el desglose. */
function movimientoCoincideFiltroMetodo(m, filtro) {
  if (filtro === 'todos') return true
  if (filtro === 'sin-definir') return !m.metodo_pago
  if (filtro === 'mixto') return m.metodo_pago === 'mixto'
  const p = parsePagosDesglose(m)
  if (p && Number(p[filtro]) > 0) return true
  return m.metodo_pago === filtro
}

const ETIQUETA_METODO = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  fiado: 'Fiado',
  uso_negocio: 'Uso en el negocio',
  sin_definir: 'Sin definir'
}

const ORDEN_METODO = ['efectivo', 'transferencia', 'tarjeta', 'fiado', 'sin_definir']

function textoMetodoPago(m) {
  let texto = '—'
  if (m.metodo_pago === 'mixto') {
    const p = parsePagosDesglose(m)
    if (p && typeof p === 'object') {
      const parts = Object.entries(p)
        .filter(([, v]) => Number(v) > 0)
        .map(
          ([k, v]) =>
            `${(ETIQUETA_METODO[k] || k)} ${fmtMoney(Number(v))}`
        )
      texto = parts.length ? parts.join(' · ') : 'Mixto'
    } else {
      texto = 'Mixto'
    }
  } else if (m.metodo_pago) {
    texto = (ETIQUETA_METODO[m.metodo_pago] || m.metodo_pago).toString()
  }
  if (String(m.motivo || '').toLowerCase().includes('pedidos ya') && texto !== '—') {
    return `Pedidos Ya · ${texto}`
  }
  return texto
}

function claveTiempo(m) {
  const t = new Date(m.fecha).getTime()
  return `${Number.isFinite(t) ? t : m.fecha}|${m.usuario || ''}`
}

function agruparVentas(lista) {
  const tiempoAGrupo = new Map()
  for (const m of lista) {
    if (!m.venta_grupo_id) continue
    const k = claveTiempo(m)
    if (!tiempoAGrupo.has(k)) tiempoAGrupo.set(k, String(m.venta_grupo_id))
  }
  const grupos = new Map()
  const orden = []
  for (const m of lista) {
    const key = String(m.venta_grupo_id || tiempoAGrupo.get(claveTiempo(m)) || claveTiempo(m))
    let fila = grupos.get(key)
    if (!fila) {
      fila = { id: `v-${key}`, fecha: m.fecha, lineas: [] }
      grupos.set(key, fila)
      orden.push(fila)
    }
    fila.lineas.push(m)
  }
  for (const fila of orden) {
    fila.lineas.sort((a, b) => Number(a.id) - Number(b.id))
    fila.numero = fila.lineas.reduce((min, l) => Math.min(min, Number(l.id)), Infinity)
  }
  return orden
}

function metodoVenta(fila) {
  const desglose = {}
  let mixto = false
  for (const m of fila.lineas) {
    const p = parsePagosDesglose(m)
    if (p && typeof p === 'object') {
      mixto = true
      for (const [k, v] of Object.entries(p)) {
        desglose[k] = (desglose[k] || 0) + Number(v || 0)
      }
    }
  }
  if (mixto && Object.values(desglose).some((v) => v > 0)) {
    return textoMetodoPago({ metodo_pago: 'mixto', pagos_desglose: desglose, motivo: fila.lineas[0]?.motivo })
  }
  return textoMetodoPago(fila.lineas[0] || {})
}

function totalVenta(fila) {
  return fila.lineas.reduce((s, m) => s + (importeSalida(m) || 0), 0)
}

const MisVentas = () => {
  const [ventas, setVentas] = useState([])
  const [loading, setLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState('')
  const [filterMetodoPago, setFilterMetodoPago] = useState('todos')
  const [fechaDesde, setFechaDesde] = useState(() => hoyISO())
  const [fechaHasta, setFechaHasta] = useState(() => hoyISO())
  const [abiertas, setAbiertas] = useState(() => new Set())
  const [anulandoId, setAnulandoId] = useState(null)

  useEffect(() => {
    const load = async () => {
      setLoading(true)
      try {
        const { data } = await movimientosAPI.getMisVentas({ limit: 10000 })
        setVentas(Array.isArray(data) ? data : [])
      } catch (error) {
        console.error('Error al cargar mis ventas:', error)
        alert(error.response?.data?.error || 'No se pudieron cargar tus ventas')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  const ventasAgrupadas = useMemo(() => {
    let lineas = [...ventas]

    if (fechaDesde) {
      const desde = new Date(`${fechaDesde}T00:00:00`)
      lineas = lineas.filter((m) => {
        const f = new Date(m.fecha)
        return !Number.isNaN(f.getTime()) && f >= desde
      })
    }
    if (fechaHasta) {
      const hasta = new Date(`${fechaHasta}T23:59:59.999`)
      lineas = lineas.filter((m) => {
        const f = new Date(m.fecha)
        return !Number.isNaN(f.getTime()) && f <= hasta
      })
    }

    let filas = agruparVentas(lineas)

    if (filterMetodoPago !== 'todos') {
      filas = filas.filter((fila) =>
        fila.lineas.some((m) => movimientoCoincideFiltroMetodo(m, filterMetodoPago))
      )
    }

    if (searchTerm.trim()) {
      const t = searchTerm.trim().toLowerCase()
      const digits = t.replace(/\D/g, '')
      const buscaNumero = /^\d+$/.test(t) || /^venta\b/.test(t)
      filas = filas.filter((fila) => {
        if (buscaNumero && digits && String(fila.numero).includes(digits)) return true
        if (t.startsWith('venta') && `venta ${fila.numero}`.includes(t)) return true
        return fila.lineas.some(
          (m) =>
            m.producto_nombre?.toLowerCase().includes(t) ||
            m.producto_codigo?.toLowerCase().includes(t) ||
            m.promo_nombre?.toLowerCase().includes(t) ||
            m.motivo?.toLowerCase().includes(t)
        )
      })
    }

    return filas
  }, [ventas, searchTerm, filterMetodoPago, fechaDesde, fechaHasta])

  const lineasVisibles = useMemo(
    () => ventasAgrupadas.flatMap((fila) => fila.lineas),
    [ventasAgrupadas]
  )

  const total = useMemo(
    () => lineasVisibles.reduce((s, m) => s + (importeSalida(m) || 0), 0),
    [lineasVisibles]
  )

  const totalesPorMetodo = useMemo(() => {
    const acc = {}
    for (const m of lineasVisibles) {
      const imp = importeSalida(m)
      if (imp == null || imp <= 0) continue

      if (m.metodo_pago === 'mixto') {
        const p = parsePagosDesglose(m)
        if (p && typeof p === 'object') {
          for (const [k, raw] of Object.entries(p)) {
            const n = Number(raw)
            if (Number.isFinite(n) && n > 0) {
              const key = String(k).toLowerCase()
              acc[key] = (acc[key] || 0) + n
            }
          }
          continue
        }
      }

      const met =
        m.metodo_pago && String(m.metodo_pago).trim()
          ? String(m.metodo_pago).toLowerCase()
          : 'sin_definir'
      acc[met] = (acc[met] || 0) + imp
    }
    return acc
  }, [lineasVisibles])

  const anularVenta = async (fila) => {
    if (anulandoId) return
    const ok = window.confirm(
      `¿Anular VENTA Nº ${fila.numero}?\n\nEl stock de los productos vuelve a sumarse.\nSi se pagó en efectivo, ese importe sale de la caja.`
    )
    if (!ok) return
    setAnulandoId(fila.id)
    try {
      const ids = fila.lineas.map((l) => l.id)
      const { data } = await ventasAPI.anular(ids)
      const ef = Number(data?.efectivo || 0)
      const partes = ['Venta anulada. El stock volvió.']
      if (Math.abs(ef) > 0.009) {
        partes.push(`Se descontaron ${fmtMoney(ef)} de efectivo en la caja.`)
      } else {
        partes.push('Esta venta no había sumado efectivo, así que el efectivo de la caja no cambia.')
      }
      if (data?.fiadoAnulado) partes.push('Se anuló el fiado pendiente.')
      alert(partes.join('\n'))
      const quitados = new Set((data?.ids || ids).map(Number))
      setVentas((prev) => prev.filter((m) => !quitados.has(Number(m.id))))
    } catch (error) {
      alert(error.response?.data?.error || 'No se pudo anular la venta')
    } finally {
      setAnulandoId(null)
    }
  }

  const toggleVenta = (id) => {
    setAbiertas((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const filasTotalesMetodo = useMemo(() => {
    return Object.entries(totalesPorMetodo)
      .filter(([, v]) => v > 0.0001)
      .sort(([a], [b]) => {
        const ia = ORDEN_METODO.indexOf(a)
        const ib = ORDEN_METODO.indexOf(b)
        if (ia === -1 && ib === -1) return a.localeCompare(b)
        if (ia === -1) return 1
        if (ib === -1) return -1
        return ia - ib
      })
  }, [totalesPorMetodo])

  if (loading) {
    return <div className="text-center py-12 text-gray-600">Cargando tus ventas...</div>
  }

  return (
    <div>
      <div className="mb-8">
        <h2 className="page-title">
          <ShoppingBag className="text-brand-600" size={32} />
          Mis ventas
        </h2>
        <p className="text-gray-600 mt-2">Historial de ventas registradas con tu usuario.</p>
      </div>

      <div className="bg-white rounded-lg shadow p-4 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="lg:col-span-2">
            <label className="text-xs text-gray-600 mb-1 block">Buscar</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
              <input
                type="text"
                placeholder="Venta, producto, código o motivo..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
              />
            </div>
          </div>
          <div>
            <label className="text-xs text-gray-600 mb-1 block">Método de pago</label>
            <select
              value={filterMetodoPago}
              onChange={(e) => setFilterMetodoPago(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
            >
              <option value="todos">Todos</option>
              <option value="efectivo">EFECTIVO</option>
              <option value="transferencia">TRANSFERENCIA</option>
              <option value="tarjeta">TARJETA</option>
              <option value="fiado">FIADO</option>
              <option value="mixto">MIXTO</option>
              <option value="sin-definir">Sin definir</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-gray-600 mb-1 block">Desde</label>
            <input
              type="date"
              value={fechaDesde}
              max={hoyISO()}
              onChange={(e) => setFechaDesde(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
            />
          </div>
          <div>
            <label className="text-xs text-gray-600 mb-1 block">Hasta</label>
            <input
              type="date"
              value={fechaHasta}
              max={hoyISO()}
              onChange={(e) => setFechaHasta(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
            />
          </div>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div className="px-4 py-3 bg-gray-50 border-b">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3 sm:gap-y-2">
            <p className="text-sm text-gray-600 flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              <span>{ventasAgrupadas.length} venta(s)</span>
              <span className="text-gray-300">·</span>
              <span>
                Total:{' '}
                <span className="font-semibold text-emerald-700 tabular-nums">{fmtMoney(total)}</span>
              </span>
            </p>
            {filasTotalesMetodo.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {filasTotalesMetodo.map(([key, val]) => (
                  <span
                    key={key}
                    title={`Total ${ETIQUETA_METODO[key] || key}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border-2 border-emerald-500 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-950 shadow-sm ring-1 ring-emerald-200/80"
                  >
                    <span className="uppercase tracking-wide text-[10px] text-emerald-800">
                      {ETIQUETA_METODO[key] || key}
                    </span>
                    <span className="tabular-nums text-sm">{fmtMoney(val)}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        {ventasAgrupadas.length === 0 ? (
          <div className="py-12 text-center text-gray-600">No hay ventas para los filtros seleccionados.</div>
        ) : (
          <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
            <table className="min-w-full">
              <thead className="bg-gray-50 sticky top-0 z-10">
                <tr>
                  <th className="px-3 sm:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Fecha</th>
                  <th className="px-3 sm:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Venta</th>
                  <th className="px-3 sm:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase hidden md:table-cell">Método</th>
                  <th className="px-3 sm:px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {ventasAgrupadas.map((fila) => {
                  const abierta = abiertas.has(fila.id)
                  const totalFila = totalVenta(fila)
                  const metodo = metodoVenta(fila)
                  const motivo = [...new Set(fila.lineas.map((l) => l.motivo).filter(Boolean))].join(' · ')
                  return (
                    <Fragment key={fila.id}>
                      <tr className="hover:bg-gray-50 cursor-pointer" onClick={() => toggleVenta(fila.id)}>
                        <td className="px-3 sm:px-6 py-3 sm:py-4 whitespace-nowrap text-sm text-gray-900">
                          {fmtDate(fila.fecha)}
                        </td>
                        <td className="px-3 sm:px-6 py-3 sm:py-4 text-sm text-gray-900">
                          <span className="inline-flex items-center gap-2 font-semibold">
                            <ChevronDown
                              size={16}
                              className={`text-brand-600 transition-transform ${abierta ? 'rotate-180' : ''}`}
                            />
                            VENTA Nº {fila.numero}
                          </span>
                          <span className="block text-xs text-gray-500 mt-0.5">
                            {fila.lineas.length} {fila.lineas.length === 1 ? 'producto' : 'productos'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              anularVenta(fila)
                            }}
                            disabled={anulandoId === fila.id}
                            className="mt-2 inline-flex px-3 py-1.5 text-xs font-bold tracking-wide uppercase rounded-lg border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-50"
                          >
                            {anulandoId === fila.id ? 'Anulando…' : 'Anular venta'}
                          </button>
                        </td>
                        <td className="px-3 sm:px-6 py-3 sm:py-4 text-sm text-gray-700 hidden md:table-cell max-w-[16rem]">
                          <span className="line-clamp-2">{metodo}</span>
                        </td>
                        <td className="px-3 sm:px-6 py-3 sm:py-4 whitespace-nowrap text-sm text-right font-semibold text-gray-900">
                          {fmtMoney(totalFila)}
                        </td>
                      </tr>
                      {abierta && (
                        <tr className="bg-gray-50">
                          <td colSpan={4} className="px-3 sm:px-6 py-3">
                            <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
                              <div className="px-3 py-2 text-xs text-gray-600 border-b border-gray-100 md:hidden">
                                {metodo}
                              </div>
                              <table className="min-w-full">
                                <thead>
                                  <tr className="text-left text-[11px] uppercase text-gray-500">
                                    <th className="px-3 py-2">Producto</th>
                                    <th className="px-3 py-2 hidden sm:table-cell">Código</th>
                                    <th className="px-3 py-2 text-right">Cantidad</th>
                                    <th className="px-3 py-2 text-right hidden sm:table-cell">P. unit.</th>
                                    <th className="px-3 py-2 text-right">Importe</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {fila.lineas.map((m) => {
                                    const imp = importeSalida(m)
                                    return (
                                      <tr key={m.id} className="border-t border-gray-100 text-sm">
                                        <td className="px-3 py-2 text-gray-900">
                                          {m.promo_nombre ? (
                                            <span className="inline-flex items-center px-1.5 py-0.5 mr-1.5 rounded text-[10px] font-bold uppercase bg-violet-100 text-violet-800">
                                              {m.promo_nombre}
                                            </span>
                                          ) : null}
                                          {m.producto_nombre}
                                        </td>
                                        <td className="px-3 py-2 text-gray-500 hidden sm:table-cell">
                                          {m.producto_codigo || '—'}
                                        </td>
                                        <td className="px-3 py-2 text-right text-gray-900">
                                          {Number(m.cantidad).toLocaleString('es-ES', {
                                            minimumFractionDigits: 0,
                                            maximumFractionDigits: 3
                                          })}
                                        </td>
                                        <td className="px-3 py-2 text-right text-gray-600 hidden sm:table-cell">
                                          {precioVentaMov(m) != null ? fmtMoney(precioVentaMov(m)) : '—'}
                                        </td>
                                        <td className="px-3 py-2 text-right font-medium text-gray-900">
                                          {imp != null ? fmtMoney(imp) : '—'}
                                        </td>
                                      </tr>
                                    )
                                  })}
                                </tbody>
                              </table>
                              <div className="flex flex-wrap justify-between gap-2 px-3 py-2 border-t border-gray-100 text-sm">
                                <span className="text-gray-600">{motivo || metodo}</span>
                                <span className="font-semibold text-gray-900">Total {fmtMoney(totalFila)}</span>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

export default MisVentas
