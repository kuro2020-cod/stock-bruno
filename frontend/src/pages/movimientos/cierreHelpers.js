import { fechaLocalISO, hoyLocalISO } from '../../utils/fechas'
import {
  esDetalleCierreV2,
  METODOS_CIERRE_ORDEN,
  METODOS_PROVEEDOR_ORDEN,
  lineasRubrosCierre,
  extraRubroCierre,
  formatAperturaCajaHora,
  detalleModificacionesCaja,
  retirosEfectivoCierre,
  totalesDiaCierre,
  SUBTITULO_RUBROS_CIERRE
} from '../../utils/cierreCajaDisplay'

export const fmtMoney = (n) =>
  `$${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export const hoyISO = hoyLocalISO
export { fechaLocalISO }

/** Fecha de caja para UI/PDF (evita corrimientos UTC; prioriza YYYY-MM-DD). */
export const formatFechaCaja = (v) => {
  if (v == null || v === '') return '—'
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return v.trim()
  const s = String(v)
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/)
  if (m) return m[1]
  const d = v instanceof Date ? v : new Date(s)
  if (Number.isNaN(d.getTime())) return s
  return fechaLocalISO(d)
}

export const labelsCierre = {
  efectivo: 'EFECTIVO',
  transferencia: 'TRANSFERENCIA',
  tarjeta: 'TARJETA',
  fiado: 'FIADO',
  sin_definir: 'SIN DEFINIR'
}

export const parseDetalleCierre = (raw) => {
  if (!raw) return {}
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw)
    } catch {
      return {}
    }
  }
  return raw
}

const fmtNeg = (n) => {
  const v = Number(n || 0)
  const cls = v < 0 ? ' style="color:#dc2626"' : ''
  return `<span class="num"${cls}>${fmtMoney(v)}</span>`
}

/** Bloque HTML de rubros discriminados para el PDF del cierre. */
export const bloqueRubrosHtml = (detalle) => {
  const rubros = lineasRubrosCierre({ detalle_metodos: detalle })
  if (!rubros.length) return ''

  const cards = rubros
    .map((r) => {
      const extra = extraRubroCierre(r)
      return `
      <div class="rubro">
        <div class="lbl">${r.label}</div>
        <div class="val">${fmtMoney(r.total)}</div>
        <div class="meta">${r.movimientos || 0} mov. · ${Number(r.unidades || 0).toLocaleString('es-ES', {
          maximumFractionDigits: 3
        })} u.</div>
        ${extra ? `<div class="meta">${extra}</div>` : ''}
      </div>`
    })
    .join('')

  return `
    <div class="rubros-wrap">
      <p class="rubros-title">Discriminación de rubros</p>
      <p class="rubros-sub">${SUBTITULO_RUBROS_CIERRE}</p>
      <div class="rubros-grid">${cards}</div>
    </div>`
}

const fmtFechaRetiro = (v) => {
  if (!v) return ''
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

const escHtml = (s) => String(s ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Contadores del dashboard, solo en el último cierre. */
export const bloqueTotalesDiaHtml = (detalle) => {
  const data = totalesDiaCierre({ detalle_metodos: detalle })
  if (!data?.items?.length) return ''
  const filas = data.items
    .map((item) => {
      const periodo =
        item.frecuencia === 'semanal' ? 'semana' : item.frecuencia === 'mensual' ? 'mes' : item.frecuencia === 'diario' ? 'día' : ''
      const valor = item.soloUnidades
        ? `${Number(item.unidades || 0).toLocaleString('es-ES', { maximumFractionDigits: 3 })}${
            item.umbral != null ? ` / ${Number(item.umbral).toLocaleString('es-ES', { maximumFractionDigits: 3 })}` : ''
          } u.`
        : fmtMoney(item.monto)
      const meta =
        item.soloUnidades || item.unidades == null
          ? ''
          : `<p class="totales-dia-meta">${Number(item.unidades).toLocaleString('es-ES', { maximumFractionDigits: 3 })} u.</p>`
      return `
        <div class="totales-dia-row">
          <span>${escHtml(item.label)}${periodo ? ` <small>(${periodo})</small>` : ''}</span>
          <strong>${valor}</strong>
        </div>
        ${meta}`
    })
    .join('')
  return `
    <div class="totales-dia">
      <p class="totales-dia-title">Contadores</p>
      <p class="totales-dia-sub">Los mismos del dashboard, al momento de este cierre</p>
      ${filas}
    </div>`
}

/** Detalle de ventas anuladas en el turno, para el PDF del cierre. */
export const bloqueVentasAnuladasHtml = (detalle) => {
  const lista = Array.isArray(detalle?.ventas_anuladas) ? detalle.ventas_anuladas : []
  if (!lista.length) return ''
  const cards = lista
    .map((v) => {
      const lineas = Array.isArray(v.lineas) ? v.lineas : []
      const productos = lineas
        .map((l) => {
          const cant = Number(l.cantidad || 0).toLocaleString('es-ES', { maximumFractionDigits: 3 })
          const cod = l.codigo ? ` · ${escHtml(l.codigo)}` : ''
          return `<li><span>${escHtml(l.producto || 'Producto')} × ${cant}${cod}</span><strong>${fmtMoney(l.importe)}</strong></li>`
        })
        .join('')
      const cuandoVenta = fmtFechaRetiro(v.venta_fecha)
      const cuandoAnula = fmtFechaRetiro(v.anulado_at)
      const meta = [
        cuandoVenta ? `Venta ${cuandoVenta}` : '',
        v.anulado_por ? `Anuló ${escHtml(v.anulado_por)}` : '',
        cuandoAnula || '',
        v.vendedor ? `Vendió ${escHtml(v.vendedor)}` : ''
      ]
        .filter(Boolean)
        .join(' · ')
      const efectivo =
        Number(v.efectivo) > 0.009 ? `<p class="anulada-meta">Efectivo descontado de la caja: ${fmtMoney(v.efectivo)}</p>` : ''
      const fiado = v.fiado_anulado ? `<p class="anulada-meta">Fiado pendiente anulado</p>` : ''
      return `
        <div class="anulada">
          <div class="anulada-hd">
            <strong>VENTA Nº ${escHtml(v.numero)}</strong>
            <strong>${fmtMoney(v.total)}</strong>
          </div>
          <p class="anulada-meta">${escHtml(v.metodo || 'Sin método')}</p>
          ${productos ? `<ul class="anulada-items">${productos}</ul>` : ''}
          ${efectivo}
          ${fiado}
          ${meta ? `<p class="anulada-meta">${meta}</p>` : ''}
        </div>`
    })
    .join('')
  return `
    <div class="anuladas">
      <p class="anuladas-title">Ventas anuladas</p>
      <p class="anuladas-sub">No suman en este cierre. El stock volvió y el efectivo indicado salió de la caja.</p>
      ${cards}
    </div>`
}

/** Detalle de retiros de efectivo para el PDF del cierre. */
export const bloqueRetirosEfectivoHtml = (detalle) => {
  const data = retirosEfectivoCierre({ detalle_metodos: detalle })
  if (!data?.lista?.length) return ''
  const filas = data.lista
    .map((r) => {
      const cuando = fmtFechaRetiro(r.fecha)
      const quien = r.registrado_por ? escHtml(r.registrado_por) : ''
      const motivo = r.motivo ? escHtml(r.motivo) : ''
      const extra = [motivo, quien, cuando].filter(Boolean).join(' · ')
      return `<li>
        <span>${extra || 'Retiro de efectivo'}</span>
        <strong>-${fmtMoney(r.monto).replace('$', '')}</strong>
      </li>`
    })
    .join('')
  return `
    <div class="retiros-wrap">
      <p class="retiros-title">Retiros de efectivo</p>
      <ul class="retiros-list">${filas}</ul>
      <p class="retiros-total">Total retiros: -${fmtMoney(data.total).replace('$', '')}</p>
    </div>`
}

/** Bloque HTML de apertura / fondo dejado para el PDF del cierre. */
export const bloqueAperturaCajaHtml = (detalle) => {
  const ap = detalle?.apertura_caja
  if (!ap || (ap.monto_apertura == null && ap.fondo_siguiente == null)) return ''

  const diff =
    ap.diferencia_fondo != null
      ? Number(ap.diferencia_fondo)
      : Number(ap.monto_apertura || 0) - Number(ap.fondo_siguiente || 0)
  const diffCls = diff < 0 ? ' style="color:#dc2626"' : diff > 0 ? ' style="color:#0369a1"' : ''
  const horaApertura = formatAperturaCajaHora(ap)
  const horaHtml = horaApertura
    ? `<p class="apertura-hora"><strong>Apertura de caja:</strong> ${horaApertura}</p>`
    : ''
  const modsHtml = detalleModificacionesCaja(ap)
    .map((mod) => {
      const titulo = mod.tipo === 'apertura' ? 'Apertura modificada' : 'Cierre modificado'
      const desde =
        mod.tipo === 'apertura' ? 'El turno anterior dejó' : 'La apertura fue'
      const hacia = mod.tipo === 'apertura' ? 'se abrió con' : 'se dejan'
      const extra =
        mod.tipo === 'cierre'
          ? ` Ajuste al efectivo: ${mod.diferencia > 0 ? '+' : ''}${fmtMoney(mod.diferencia)}.`
          : ` Diferencia: ${mod.diferencia > 0 ? '+' : ''}${fmtMoney(mod.diferencia)}.`
      const quien = mod.quien ? ` Lo cambió ${mod.quien}.` : ''
      return `<p class="apertura-mod"><strong>${titulo}.</strong> ${desde} ${fmtMoney(mod.anterior)} y ${hacia} ${fmtMoney(mod.nuevo)}.${extra}${quien}</p>`
    })
    .join('')

  return `
    <div class="apertura-wrap">
      <p class="apertura-title">Inicio y cierre de caja</p>
      ${modsHtml}
      ${horaHtml}
      <div class="apertura-grid">
        <div class="apertura-card">
          <div class="lbl">Apertura de caja</div>
          <div class="val">${fmtMoney(ap.monto_apertura || 0)}</div>
        </div>
        <div class="apertura-card">
          <div class="lbl">Cierre / fondo dejado</div>
          <div class="val">${fmtMoney(ap.fondo_siguiente || 0)}</div>
        </div>
        <div class="apertura-card">
          <div class="lbl">Ajuste al efectivo</div>
          <div class="val"${diffCls}>${diff > 0 ? '+' : ''}${fmtMoney(diff)}</div>
        </div>
      </div>
    </div>`
}

export const filasTablaMetodosHtml = (metodosObj) => {
  if (esDetalleCierreV2(metodosObj)) {
    const filasVentas = METODOS_CIERRE_ORDEN.map((k) => {
      const m = metodosObj.ventas?.[k] || {}
      return `<tr>
        <td>${labelsCierre[k]}</td>
        <td class="num">${fmtMoney(m.total || 0)}</td>
        <td class="num">${m.movimientos ?? 0}</td>
      </tr>`
    }).join('')

    const filasProv = METODOS_PROVEEDOR_ORDEN.map((k) => {
      const m = metodosObj.proveedores?.[k] || {}
      return `<tr>
        <td>${labelsCierre[k]}</td>
        <td class="num" style="color:#dc2626">-${fmtMoney(m.total || 0).replace('$', '')}</td>
        <td class="num">${m.movimientos ?? 0}</td>
      </tr>`
    }).join('')

    const filasNeto = METODOS_CIERRE_ORDEN.map((k) => {
      const m = metodosObj.neto?.[k] || {}
      const neto = Number(m.neto ?? m.total ?? 0)
      const ajuste =
        k === 'efectivo' && m.ajuste_fondo != null && Number(m.ajuste_fondo) !== 0
          ? ` <span class="muted">(incl. ajuste fondo ${Number(m.ajuste_fondo) > 0 ? '+' : ''}${fmtMoney(m.ajuste_fondo)})</span>`
          : ''
      return `<tr>
        <td><strong>${labelsCierre[k]}</strong>${ajuste}</td>
        <td>${fmtNeg(neto)}</td>
        <td class="num muted">${m.movimientos ?? 0}</td>
      </tr>`
    }).join('')

    const ap = metodosObj.apertura_caja
    const horaApertura = ap ? formatAperturaCajaHora(ap) : null
    const filasMods = ap
      ? detalleModificacionesCaja(ap)
          .map((mod) => {
            const titulo = mod.tipo === 'apertura' ? 'Apertura modificada' : 'Cierre modificado'
            const detalle =
              mod.tipo === 'apertura'
                ? `Turno anterior ${fmtMoney(mod.anterior)} → apertura ${fmtMoney(mod.nuevo)} (${mod.diferencia > 0 ? '+' : ''}${fmtMoney(mod.diferencia)})${mod.quien ? `. ${mod.quien}` : ''}`
                : `Apertura ${fmtMoney(mod.anterior)} → se dejan ${fmtMoney(mod.nuevo)} (ajuste ${mod.diferencia > 0 ? '+' : ''}${fmtMoney(mod.diferencia)})${mod.quien ? `. ${mod.quien}` : ''}`
            return `<tr>
        <td><strong>${titulo}</strong></td>
        <td class="num" colspan="2">${detalle}</td>
      </tr>`
          })
          .join('')
      : ''
    const bloqueApertura =
      ap && (ap.monto_apertura != null || ap.fondo_siguiente != null)
        ? `
      <tr><td colspan="3" style="background:#ecfdf5;font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#047857;padding:10px 14px;">Inicio / fondo de caja</td></tr>
      ${filasMods}
      ${
        horaApertura
          ? `<tr>
        <td><strong>Apertura de caja</strong></td>
        <td class="num muted" colspan="2">${horaApertura}</td>
      </tr>`
          : ''
      }
      <tr>
        <td>Inicio de caja</td>
        <td class="num">${fmtMoney(ap.monto_apertura || 0)}</td>
        <td class="num muted">—</td>
      </tr>
      <tr>
        <td>Fondo dejado (siguiente turno)</td>
        <td class="num">${fmtMoney(ap.fondo_siguiente || 0)}</td>
        <td class="num muted">—</td>
      </tr>
      <tr>
        <td><strong>Diferencia (ajuste efectivo)</strong></td>
        <td>${fmtNeg(ap.diferencia_fondo ?? Number(ap.monto_apertura || 0) - Number(ap.fondo_siguiente || 0))}</td>
        <td class="num muted">—</td>
      </tr>`
        : ''

    const totalVentas = METODOS_CIERRE_ORDEN.reduce(
      (s, k) => s + Number(metodosObj.ventas?.[k]?.total ?? 0),
      0
    )
    const totalProv = METODOS_PROVEEDOR_ORDEN.reduce(
      (s, k) => s + Number(metodosObj.proveedores?.[k]?.total ?? 0),
      0
    )
    const totalNeto = METODOS_CIERRE_ORDEN.reduce(
      (s, k) => s + Number(metodosObj.neto?.[k]?.neto ?? metodosObj.neto?.[k]?.total ?? 0),
      0
    )

    return `
      <tr><td colspan="3" style="background:#ecfdf5;font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#047857;padding:10px 14px;">Ventas del día</td></tr>
      ${filasVentas}
      <tr><td colspan="3" style="background:#fef2f2;font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#b91c1c;padding:10px 14px;">Pagos a proveedores (egreso)</td></tr>
      ${filasProv}
      ${bloqueApertura}
      <tr><td colspan="3" style="background:#f0f9ff;font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#0369a1;padding:10px 14px;">Neto por método</td></tr>
      ${filasNeto}
      <tr style="background:#f8fafc;font-weight:700;">
        <td>Resumen</td>
        <td class="num">Ventas ${fmtMoney(totalVentas)} · Prov. -${fmtMoney(totalProv).replace('$', '')}</td>
        <td class="num">${fmtNeg(totalNeto)}</td>
      </tr>`
  }

  return Object.keys(labelsCierre)
    .map((k) => {
      const m = metodosObj?.[k] || {}
      return `<tr>
        <td>${labelsCierre[k]}</td>
        <td class="num">${fmtMoney(m.total || 0)}</td>
        <td class="num">${m.movimientos ?? 0}</td>
      </tr>`
    })
    .join('')
}
