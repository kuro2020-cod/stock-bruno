import { Fragment, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { movimientosAPI, ventasAPI } from '../../services/api'
import { Search, ArrowLeft, ChevronDown } from 'lucide-react'
import { parsePagosDesglose } from '../../utils/movimientosPromo'
import { addDaysISO, hoyLocalISO } from '../../utils/fechas'

const hoyISO = hoyLocalISO

function textoMetodoPago(m) {
  let texto = '—'
  if (m.metodo_pago === 'mixto') {
    const p = parsePagosDesglose(m)
    if (p && typeof p === 'object') {
      const parts = Object.entries(p)
        .filter(([, v]) => Number(v) > 0)
        .map(
          ([k, v]) =>
            `${k.toUpperCase()} $${Number(v).toLocaleString('es-ES', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2
            })}`
        )
      texto = parts.length ? `Mixto (${parts.join(' · ')})` : 'MIXTO'
    } else {
      texto = 'MIXTO'
    }
  } else if (m.metodo_pago === 'uso_negocio') {
    texto = 'USO EN EL NEGOCIO'
  } else if (m.metodo_pago) {
    texto = m.metodo_pago.toUpperCase()
  }
  if (String(m.motivo || '').toLowerCase().includes('pedidos ya') && texto !== '—') {
    return `PEDIDOS YA · ${texto}`
  }
  return texto
}

/** Filtro por medio: incluye líneas mixtas que tengan ese medio en el desglose. */
function movimientoCoincideFiltroMetodo(m, filtro) {
  if (filtro === 'todos') return true
  if (filtro === 'sin-definir') return !m.metodo_pago
  if (filtro === 'mixto') return m.metodo_pago === 'mixto'
  const p = parsePagosDesglose(m)
  if (p && Number(p[filtro]) > 0) return true
  return m.metodo_pago === filtro
}

function esLineaVenta(m) {
  return m?.tipo === 'salida' && Boolean(m.metodo_pago || m.venta_grupo_id)
}

function claveTiempo(m) {
  const t = new Date(m.fecha).getTime()
  return `${Number.isFinite(t) ? t : m.fecha}|${m.usuario || ''}`
}

function agruparMovimientos(lista) {
  const tiempoAGrupo = new Map()
  for (const m of lista) {
    if (!esLineaVenta(m) || !m.venta_grupo_id) continue
    const k = claveTiempo(m)
    if (!tiempoAGrupo.has(k)) tiempoAGrupo.set(k, String(m.venta_grupo_id))
  }
  const grupos = new Map()
  const orden = []
  for (const m of lista) {
    if (!esLineaVenta(m)) {
      orden.push({ tipo: 'mov', id: `m-${m.id}`, fecha: m.fecha, mov: m })
      continue
    }
    const key = String(m.venta_grupo_id || tiempoAGrupo.get(claveTiempo(m)) || claveTiempo(m))
    let fila = grupos.get(key)
    if (!fila) {
      fila = { tipo: 'venta', id: `v-${key}`, fecha: m.fecha, lineas: [] }
      grupos.set(key, fila)
      orden.push(fila)
    }
    fila.lineas.push(m)
  }
  for (const fila of orden) {
    if (fila.tipo !== 'venta') continue
    fila.lineas.sort((a, b) => Number(a.id) - Number(b.id))
    fila.numero = fila.lineas.reduce((min, l) => Math.min(min, Number(l.id)), Infinity)
    fila.usuario = fila.lineas.find((l) => l.usuario)?.usuario || 'Sistema'
  }
  return orden
}

const MovimientosRegistro = () => {
  const [movimientos, setMovimientos] = useState([])
  const [movimientosFiltrados, setMovimientosFiltrados] = useState([])
  const [loading, setLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState('')
  const [filterTipo, setFilterTipo] = useState('todos')
  const [filterMetodoPago, setFilterMetodoPago] = useState('todos')
  const [fechaDesde, setFechaDesde] = useState(() => addDaysISO(hoyISO(), -14))
  const [fechaHasta, setFechaHasta] = useState(() => hoyISO())
  const [currentPage, setCurrentPage] = useState(1)
  const [abiertas, setAbiertas] = useState(() => new Set())
  const [anulandoId, setAnulandoId] = useState(null)
  const itemsPerPage = 12

  useEffect(() => {
    loadMovimientos()
  }, [])

  useEffect(() => {
    filtrarMovimientos()
  }, [searchTerm, filterTipo, filterMetodoPago, fechaDesde, fechaHasta, movimientos])

  useEffect(() => {
    setCurrentPage(1)
  }, [searchTerm, filterTipo, filterMetodoPago, fechaDesde, fechaHasta])

  const loadMovimientos = async () => {
    try {
      const response = await movimientosAPI.getAll({ limit: 100000 })
      setMovimientos(response.data)
    } catch (error) {
      console.error('Error al cargar movimientos:', error)
    } finally {
      setLoading(false)
    }
  }

  const lineaCoincideBusqueda = (m, term) =>
    m.producto_nombre?.toLowerCase().includes(term) ||
    m.producto_codigo?.toLowerCase().includes(term) ||
    m.promo_nombre?.toLowerCase().includes(term) ||
    m.motivo?.toLowerCase().includes(term) ||
    m.usuario?.toLowerCase().includes(term)

  const filtrarMovimientos = () => {
    let filtrados = [...movimientos]

    if (filterTipo !== 'todos') {
      filtrados = filtrados.filter((m) => m.tipo === filterTipo)
    }

    if (fechaDesde) {
      const desde = new Date(`${fechaDesde}T00:00:00`)
      filtrados = filtrados.filter((m) => new Date(m.fecha) >= desde)
    }
    if (fechaHasta) {
      const hasta = new Date(`${fechaHasta}T23:59:59.999`)
      filtrados = filtrados.filter((m) => new Date(m.fecha) <= hasta)
    }

    let filas = agruparMovimientos(filtrados)
    if (filterMetodoPago !== 'todos') {
      filas = filas.filter((fila) =>
        fila.tipo === 'venta'
          ? fila.lineas.some((m) => movimientoCoincideFiltroMetodo(m, filterMetodoPago))
          : movimientoCoincideFiltroMetodo(fila.mov, filterMetodoPago)
      )
    }
    if (searchTerm) {
      const term = searchTerm.toLowerCase()
      filas = filas.filter((fila) => {
        if (fila.tipo === 'venta') {
          const digits = term.replace(/\D/g, '')
          const buscaNumero = /^\d+$/.test(term) || /^venta\b/.test(term)
          if (buscaNumero && digits && String(fila.numero).includes(digits)) return true
          if (term.startsWith('venta') && `venta ${fila.numero}`.includes(term)) return true
          return fila.lineas.some((m) => lineaCoincideBusqueda(m, term))
        }
        return lineaCoincideBusqueda(fila.mov, term)
      })
    }

    setMovimientosFiltrados(filas)
  }

  const totalPages = Math.max(1, Math.ceil(movimientosFiltrados.length / itemsPerPage))
  const currentPageSafe = Math.min(currentPage, totalPages)
  const startIndex = (currentPageSafe - 1) * itemsPerPage
  const movimientosPaginados = movimientosFiltrados.slice(startIndex, startIndex + itemsPerPage)

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages)
    }
  }, [currentPage, totalPages])

  const getTipoColor = (tipo) => {
    switch (tipo) {
      case 'entrada':
        return 'bg-green-100 text-green-800'
      case 'salida':
        return 'bg-red-100 text-red-800'
      case 'baja':
        return 'bg-rose-100 text-rose-900'
      case 'ajuste':
        return 'bg-blue-100 text-blue-800'
      case 'pago_proveedor':
        return 'bg-orange-100 text-orange-800'
      default:
        return 'bg-gray-100 text-gray-800'
    }
  }

  const etiquetaTipo = (tipo, movimiento) => {
    if (tipo === 'pago_proveedor') return 'PAGO PROVEEDOR'
    if (tipo === 'baja') return 'BAJA'
    const codigo = String(movimiento?.producto_codigo || '')
      .trim()
      .toUpperCase()
    if (tipo === 'ajuste' && codigo === 'REINICIO-CAFE') {
      return 'REINICIO CAFÉ'
    }
    if (tipo === 'ajuste' && codigo === 'REINICIO-MILANESAS') {
      return 'REINICIO MILANESAS'
    }
    if (tipo === 'ajuste' && codigo === 'REINICIO-SANDWICH-MIL') {
      return 'REINICIO SANDWICH MIL.'
    }
    if (tipo === 'ajuste' && codigo === 'REINICIO-ROLLITOS-JQ') {
      return 'REINICIO ROLLITOS JQ'
    }
    if (tipo === 'ajuste' && codigo === 'REINICIO-CIGARRILLOS') {
      return 'REINICIO CIGARRILLOS'
    }
    return tipo.toUpperCase()
  }

  const precioVentaMov = (m) => {
    if (m.tipo === 'salida' && m.precio_unitario != null && m.precio_unitario !== '') {
      return Number(m.precio_unitario)
    }
    const codigo = String(m?.producto_codigo || '')
      .trim()
      .toUpperCase()
    if (
      m.tipo === 'ajuste' &&
      (codigo === 'REINICIO-MILANESAS' ||
        codigo === 'REINICIO-SANDWICH-MIL' ||
        codigo === 'REINICIO-ROLLITOS-JQ' ||
        codigo === 'REINICIO-CIGARRILLOS') &&
      m.precio_unitario != null &&
      m.precio_unitario !== ''
    ) {
      return Number(m.precio_unitario)
    }
    return null
  }

  const importeSalida = (m) => {
    if (m.tipo === 'pago_proveedor') {
      const total = Number(m.monto_total)
      return Number.isFinite(total) ? -total : null
    }
    if (m._esPromoAgrupada && m._importePromo != null) {
      return Number(m._importePromo)
    }
    const codigo = String(m?.producto_codigo || '')
      .trim()
      .toUpperCase()
    if (
      m.tipo === 'ajuste' &&
      (codigo === 'REINICIO-MILANESAS' ||
        codigo === 'REINICIO-SANDWICH-MIL' ||
        codigo === 'REINICIO-ROLLITOS-JQ' ||
        codigo === 'REINICIO-CIGARRILLOS')
    ) {
      const pu = Number(m.precio_unitario)
      if (!Number.isFinite(pu)) return null
      return pu
    }
    const pu = precioVentaMov(m)
    if (pu == null || Number.isNaN(pu)) return null
    return m.cantidad * pu
  }

  const fmtImporte = (n) =>
    `$${Math.abs(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

  const totalVenta = (fila) =>
    fila.lineas.reduce((s, m) => {
      const imp = importeSalida(m)
      return s + (imp == null || Number.isNaN(imp) ? 0 : imp)
    }, 0)

  const metodoVenta = (fila) => {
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
        partes.push(`Se descontaron ${fmtImporte(ef)} de efectivo en la caja.`)
      } else {
        partes.push('Esta venta no había sumado efectivo, así que el efectivo de la caja no cambia.')
      }
      if (data?.fiadoAnulado) partes.push('Se anuló el fiado pendiente.')
      alert(partes.join('\n'))
      const quitados = new Set((data?.ids || ids).map(Number))
      setMovimientos((prev) => prev.filter((m) => !quitados.has(Number(m.id))))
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

  const formatDate = (dateString) => {
    const date = new Date(dateString)
    return date.toLocaleString('es-ES', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })
  }

  if (loading) {
    return <div className="text-center py-12">Cargando movimientos...</div>
  }

  return (
    <div>
      <div className="mb-6">
        <Link
          to="/movimientos"
          className="inline-flex items-center gap-2 text-sm font-medium text-brand-600 hover:text-brand-800"
        >
          <ArrowLeft size={18} />
          Volver al menú de Movimientos
        </Link>
      </div>

      <div className="page-toolbar">
        <h2 className="page-title">Movimientos</h2>
      </div>

      <div className="bg-white rounded-lg shadow p-4 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
          <div className="flex flex-col">
            <label className="text-xs text-gray-600 mb-1 opacity-0 select-none">Buscar</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
              <input
                type="text"
                placeholder="Buscar por venta, producto, proveedor, código, motivo o usuario..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
              />
            </div>
          </div>
          <div className="flex flex-col">
            <label className="text-xs text-gray-600 mb-1 opacity-0 select-none">Tipo</label>
            <select
              value={filterTipo}
              onChange={(e) => setFilterTipo(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
            >
              <option value="todos">Todos los tipos</option>
              <option value="entrada">Entradas</option>
              <option value="salida">Salidas</option>
              <option value="baja">Bajas</option>
              <option value="ajuste">Ajustes</option>
              <option value="pago_proveedor">Pagos a proveedores</option>
            </select>
          </div>
          <div className="flex flex-col">
            <label className="text-xs text-gray-600 mb-1">Metodo de pago</label>
            <select
              value={filterMetodoPago}
              onChange={(e) => setFilterMetodoPago(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
            >
              <option value="todos">Todos</option>
              <option value="efectivo">EFECTIVO</option>
              <option value="transferencia">TRANSFERENCIA</option>
              <option value="tarjeta">TARJETA</option>
              <option value="fiado">FIADO</option>
              <option value="mixto">Mixto (varios medios)</option>
              <option value="sin-definir">Sin definir</option>
            </select>
          </div>
          <div className="flex flex-col">
            <label className="text-xs text-gray-600 mb-1">Desde</label>
            <input
              type="date"
              value={fechaDesde}
              max={hoyISO()}
              onChange={(e) => setFechaDesde(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
              aria-label="Fecha desde"
            />
          </div>
          <div className="flex flex-col">
            <label className="text-xs text-gray-600 mb-1">Hasta</label>
            <input
              type="date"
              value={fechaHasta}
              max={hoyISO()}
              onChange={(e) => setFechaHasta(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
              aria-label="Fecha hasta"
            />
          </div>
        </div>
        {(searchTerm || filterTipo !== 'todos' || filterMetodoPago !== 'todos') && (
          <div className="mt-3 text-sm text-gray-600">
            Mostrando {movimientosFiltrados.length} registros
          </div>
        )}
      </div>

      {movimientos.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-12 text-center">
          <p className="text-gray-600">No hay movimientos registrados</p>
        </div>
      ) : movimientosFiltrados.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-12 text-center">
          <p className="text-gray-600">No se encontraron movimientos con los filtros aplicados</p>
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="overflow-x-auto overflow-y-auto max-h-[65vh]">
            <table className="min-w-full">
              <thead className="bg-gray-50 sticky top-0 z-10">
                <tr>
                  <th className="px-3 sm:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Fecha</th>
                  <th className="px-3 sm:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Detalle</th>
                  <th className="px-3 sm:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase hidden md:table-cell">Método de pago</th>
                  <th className="px-3 sm:px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase">Total</th>
                  <th className="px-3 sm:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase hidden lg:table-cell">Usuario</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {movimientosPaginados.map((fila) => {
                  if (fila.tipo === 'venta') {
                    const abierta = abiertas.has(fila.id)
                    const total = totalVenta(fila)
                    const metodo = metodoVenta(fila)
                    return (
                      <Fragment key={fila.id}>
                        <tr
                          className="hover:bg-sky-50 cursor-pointer"
                          onClick={() => toggleVenta(fila.id)}
                        >
                          <td className="px-3 sm:px-6 py-3 sm:py-4 whitespace-nowrap text-sm text-gray-900">
                            {formatDate(fila.fecha)}
                          </td>
                          <td className="px-3 sm:px-6 py-3 sm:py-4 text-sm text-gray-900">
                            <span className="inline-flex items-center gap-2 font-semibold">
                              <ChevronDown
                                size={16}
                                className={`text-sky-700 transition-transform ${abierta ? 'rotate-180' : ''}`}
                              />
                              {fila.lineas.every((l) => l.metodo_pago === 'uso_negocio')
                                ? `USO NEGOCIO Nº ${fila.numero}`
                                : `VENTA Nº ${fila.numero}`}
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
                          <td className="px-3 sm:px-6 py-3 sm:py-4 text-sm text-gray-600 hidden md:table-cell max-w-[16rem]">
                            <span className="line-clamp-2">{metodo}</span>
                          </td>
                          <td
                            className={`px-3 sm:px-6 py-3 sm:py-4 whitespace-nowrap text-right text-sm font-semibold ${
                              total < 0 ? 'text-red-700' : 'text-gray-900'
                            }`}
                          >
                            {total < 0 ? '-' : ''}
                            {fmtImporte(total)}
                          </td>
                          <td className="px-3 sm:px-6 py-3 sm:py-4 whitespace-nowrap text-sm text-gray-500 hidden lg:table-cell">
                            {fila.usuario}
                          </td>
                        </tr>
                        {abierta && (
                          <tr className="bg-sky-50/60">
                            <td colSpan={5} className="px-3 sm:px-6 py-3">
                              <div className="rounded-lg border border-sky-100 bg-white overflow-hidden">
                                <div className="px-3 py-2 text-xs text-gray-600 border-b border-sky-100 md:hidden">
                                  {metodo} · {fila.usuario}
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
                                            {precioVentaMov(m) != null ? fmtImporte(precioVentaMov(m)) : '—'}
                                          </td>
                                          <td className={`px-3 py-2 text-right font-medium ${imp != null && imp < 0 ? 'text-red-700' : 'text-gray-900'}`}>
                                            {imp != null ? `${imp < 0 ? '-' : ''}${fmtImporte(imp)}` : '—'}
                                          </td>
                                        </tr>
                                      )
                                    })}
                                  </tbody>
                                </table>
                                <div className="flex flex-wrap justify-between gap-2 px-3 py-2 border-t border-sky-100 text-sm">
                                  <span className="text-gray-600">{metodo}</span>
                                  <span className="font-semibold text-gray-900">
                                    Total {total < 0 ? '-' : ''}
                                    {fmtImporte(total)}
                                  </span>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  }
                  const movimiento = fila.mov
                  const imp = importeSalida(movimiento)
                  return (
                    <tr key={fila.id} className="hover:bg-gray-50">
                      <td className="px-3 sm:px-6 py-3 sm:py-4 whitespace-nowrap text-sm text-gray-900">
                        {formatDate(movimiento.fecha)}
                      </td>
                      <td className="px-3 sm:px-6 py-3 sm:py-4 text-sm text-gray-900">
                        <span className="font-medium">{movimiento.producto_nombre}</span>
                        <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] font-medium ${getTipoColor(movimiento.tipo)}`}>
                          {etiquetaTipo(movimiento.tipo, movimiento)}
                        </span>
                        <span className="block text-xs text-gray-500 mt-0.5">
                          {movimiento.tipo === 'pago_proveedor'
                            ? movimiento.motivo || 'Pago a proveedor'
                            : `${movimiento.tipo === 'entrada' ? '+' : movimiento.tipo === 'salida' || movimiento.tipo === 'baja' ? '-' : ''}${Number(movimiento.cantidad).toLocaleString('es-ES', { maximumFractionDigits: 3 })} · ${movimiento.producto_codigo || 'sin código'}`}
                        </span>
                      </td>
                      <td className="px-3 sm:px-6 py-3 sm:py-4 text-sm text-gray-500 hidden md:table-cell">
                        {textoMetodoPago(movimiento)}
                      </td>
                      <td className={`px-3 sm:px-6 py-3 sm:py-4 whitespace-nowrap text-right text-sm font-medium ${imp != null && imp < 0 ? 'text-red-700' : 'text-gray-800'}`}>
                        {imp != null ? `${imp < 0 ? '-' : ''}${fmtImporte(imp)}` : '—'}
                      </td>
                      <td className="px-3 sm:px-6 py-3 sm:py-4 whitespace-nowrap text-sm text-gray-500 hidden lg:table-cell">
                        {movimiento.usuario || 'Sistema'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col md:flex-row items-center justify-between gap-3 px-3 sm:px-6 py-4 border-t border-gray-200">
            <p className="text-sm text-gray-600">
              Mostrando {movimientosFiltrados.length === 0 ? 0 : startIndex + 1} a{' '}
              {Math.min(startIndex + itemsPerPage, movimientosFiltrados.length)} de {movimientosFiltrados.length}{' '}
              registros
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                disabled={currentPageSafe === 1}
                className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50"
              >
                Anterior
              </button>
              <span className="text-sm text-gray-700">
                Página {currentPageSafe} de {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                disabled={currentPageSafe === totalPages}
                className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50"
              >
                Siguiente
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default MovimientosRegistro
