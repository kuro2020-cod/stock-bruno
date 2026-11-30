import { fmtMoney } from '../utils/cierreCajaDisplay'

const fmtCant = (n) =>
  Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: 3 })

const fmtCuando = (v) => {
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

export default function VentasAnuladasCierre({ ventas, compact = false }) {
  const lista = Array.isArray(ventas) ? ventas : []
  if (!lista.length) return null

  return (
    <div className={compact ? 'space-y-2' : 'rounded-xl border border-rose-100 bg-rose-50 p-4 space-y-3 dark:border-rose-500/40 dark:bg-rose-950/40'}>
      <div>
        <p className={`font-bold uppercase tracking-wide text-rose-800 dark:text-rose-300 ${compact ? 'text-[10px]' : 'text-xs'}`}>
          Ventas anuladas
        </p>
        {!compact && (
          <p className="text-[11px] text-gray-600 mt-0.5 dark:text-slate-300">
            Salieron del turno: el stock volvió y el efectivo de cada una ya no suma en la caja.
          </p>
        )}
      </div>
      {lista.map((v) => {
        const lineas = Array.isArray(v.lineas) ? v.lineas : []
        const cuando = [
          fmtCuando(v.venta_fecha) ? `Venta ${fmtCuando(v.venta_fecha)}` : '',
          v.anulado_por ? `Anuló ${v.anulado_por}` : '',
          fmtCuando(v.anulado_at)
        ]
          .filter(Boolean)
          .join(' · ')
        return (
          <div
            key={`${v.numero}-${v.anulado_at || ''}`}
            className={`rounded-lg border border-rose-100 bg-white dark:border-rose-500/40 dark:bg-slate-900 ${compact ? 'px-2.5 py-2' : 'px-3 py-3'}`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className={`font-semibold text-gray-900 dark:text-slate-100 ${compact ? 'text-sm' : 'text-base'}`}>
                VENTA Nº {v.numero}
              </p>
              <p className="text-sm font-semibold tabular-nums text-rose-800 dark:text-rose-300">
                {fmtMoney(v.total)}
              </p>
            </div>
            <p className="text-[11px] text-gray-600 mt-0.5 dark:text-slate-300">
              {v.metodo || 'Sin método'}
              {Number(v.efectivo) > 0.009 ? ` · Efectivo descontado ${fmtMoney(v.efectivo)}` : ''}
              {v.fiado_anulado ? ' · Fiado anulado' : ''}
            </p>
            {lineas.length > 0 && (
              <ul className={`mt-2 space-y-1 ${compact ? 'text-xs' : 'text-sm'}`}>
                {lineas.map((l, i) => (
                  <li key={`${v.numero}-${i}`} className="flex justify-between gap-3 text-gray-800 dark:text-slate-100">
                    <span className="min-w-0">
                      {l.producto || 'Producto'}
                      <span className="text-gray-500 dark:text-slate-400"> × {fmtCant(l.cantidad)}</span>
                      {l.codigo ? <span className="text-gray-400 dark:text-slate-400"> · {l.codigo}</span> : null}
                    </span>
                    <span className="tabular-nums shrink-0">{fmtMoney(l.importe)}</span>
                  </li>
                ))}
              </ul>
            )}
            {cuando ? <p className="text-[11px] text-gray-500 mt-2 dark:text-slate-400">{cuando}</p> : null}
            {v.vendedor ? <p className="text-[11px] text-gray-500 dark:text-slate-400">Vendió {v.vendedor}</p> : null}
          </div>
        )
      })}
    </div>
  )
}
