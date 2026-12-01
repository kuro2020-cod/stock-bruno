import { filasTotalesDia, fmtMoney } from '../utils/cierreCajaDisplay'

const fmtU = (n) =>
  Number(n || 0).toLocaleString('es-ES', { maximumFractionDigits: 3 })

function notaPeriodo(frecuencia) {
  if (frecuencia === 'semanal') return 'semana'
  if (frecuencia === 'mensual') return 'mes'
  if (frecuencia === 'diario') return 'día'
  return ''
}

function valorFila(item) {
  if (item.soloUnidades) {
    const tope = item.umbral != null && Number.isFinite(item.umbral) ? ` / ${fmtU(item.umbral)}` : ''
    return `${fmtU(item.unidades)}${tope} u.`
  }
  return fmtMoney(item.monto)
}

/** Contadores del dashboard. Solo llega en el último cierre. */
export default function TotalesDiaCierre({ totales, compact = false }) {
  const items = filasTotalesDia(totales)
  if (!items.length) return null
  return (
    <div
      className={
        compact
          ? 'rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sky-950 dark:border-sky-500/40 dark:bg-sky-950/40 dark:text-sky-100'
          : 'rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sky-950 dark:border-sky-500/40 dark:bg-sky-950/40 dark:text-sky-100'
      }
    >
      <p className="text-xs font-bold uppercase tracking-wide text-sky-800 dark:text-sky-200">
        Contadores
      </p>
      {!compact && (
        <p className="text-[11px] text-sky-800/80 dark:text-sky-200/80 mb-2">
          Los mismos del dashboard, al momento de este cierre. Solo en el último cierre.
        </p>
      )}
      <div className={compact ? 'mt-1 space-y-1' : 'space-y-1'}>
        {items.map((item) => {
          const periodo = notaPeriodo(item.frecuencia)
          return (
            <div key={item.key} className="flex items-baseline justify-between gap-3 text-sm">
              <span>
                {item.label}
                {periodo ? (
                  <span className="block text-[11px] text-sky-800/70 dark:text-sky-200/70">{periodo}</span>
                ) : null}
              </span>
              <span className="text-right">
                <strong className="tabular-nums">{valorFila(item)}</strong>
                {!item.soloUnidades && item.unidades != null && (
                  <span className="block text-[11px] text-sky-800/70 dark:text-sky-200/70">
                    {fmtU(item.unidades)} u.
                  </span>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
