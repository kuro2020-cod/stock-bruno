import db from '../database/db.js';
import { getContadorCafeMaquinaMes } from '../services/cafeMaquina.js';
import { Fiado } from './Fiado.js';
import { AperturaCaja } from './AperturaCaja.js';
import { esRolAdmin } from '../utils/roles.js';
import { aliasesUsuario } from '../utils/usuarioAliases.js';
import crypto from 'crypto';

const round4 = (n) => Math.round(Number(n) * 10000) / 10000;
const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** Evita 733.33 × 3 = 2199.99 cuando la promo vale 2200. */
function cerrarCentavosGruposPromo(detalle) {
  const groups = new Map();
  for (const d of detalle || []) {
    if (d.es_cobro_fiado || !d.promo_id || d.promo_total == null) continue;
    const key = `${d.promo_id}|${d.promo_unidades || 1}|${d.promo_total}`;
    if (!groups.has(key)) groups.set(key, { target: round2(d.promo_total), lines: [] });
    groups.get(key).lines.push(d);
  }
  for (const { target, lines } of groups.values()) {
    const sum = round2(lines.reduce((s, d) => s + round2(d.subtotalLinea), 0));
    const diff = round2(target - sum);
    if (Math.abs(diff) < 0.001 || Math.abs(diff) > 0.05) continue;
    const last = lines[lines.length - 1];
    last.subtotalLinea = round2(last.subtotalLinea + diff);
    if (last.cantidad > 0) last.precio = round4(last.subtotalLinea / last.cantidad);
  }
}

const METODOS_VALIDOS = ['efectivo', 'transferencia', 'tarjeta', 'fiado', 'uso_negocio'];

/** Café máquina: precio fijo de lista (sin descuentos manuales del carrito). */
function esProductoCafeMaquina(producto) {
  const n = String(producto?.nombre || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!n) return false;
  return n.includes('cafe') && n.includes('maquin');
}

function etiquetaVendedor(authUser) {
  if (!authUser) return 'Sistema';
  const label = [authUser.apellido, authUser.nombre].filter(Boolean).join(', ').trim();
  return label || authUser.usuario || 'Sistema';
}

/**
 * Une montos por método (varias líneas del mismo medio).
 */
function mergeMontosPorMetodo(pagosArr) {
  const acc = {};
  for (const raw of pagosArr || []) {
    const m = String(raw.metodo || '')
      .trim()
      .toLowerCase();
    if (!METODOS_VALIDOS.includes(m)) continue;
    const v = round2(raw.monto);
    if (Number.isNaN(v) || v <= 0) continue;
    acc[m] = round2((acc[m] || 0) + v);
  }
  return acc;
}

/**
 * Reparte cada medio de pago entre líneas proporcionalmente al subtotal de la línea.
 */
function allocarDesgloseLineas(lineTotals, montosPorMetodo) {
  const T = lineTotals.reduce((a, b) => a + b, 0);
  if (T <= 0) {
    throw new Error('Total inválido');
  }
  const metodos = Object.entries(montosPorMetodo).filter(([, g]) => g > 0.001);
  if (metodos.length === 0) {
    throw new Error('Sin montos de pago');
  }
  const n = lineTotals.length;
  const out = lineTotals.map(() => ({}));

  for (const [metodo, G] of metodos) {
    let assigned = 0;
    for (let i = 0; i < n; i++) {
      const isLast = i === n - 1;
      const parte = isLast ? round2(G - assigned) : round2((lineTotals[i] / T) * G);
      out[i][metodo] = parte;
      assigned = round2(assigned + parte);
    }
  }
  return out;
}

/** Si hay fiado, los otros medios son fijos y el fiado cubre el resto del total real. */
function ajustarFiadoComoResto(merged, totalRed) {
  if (!merged || merged.fiado == null) return merged;
  const otrosKeys = Object.keys(merged).filter((k) => k !== 'fiado');
  if (otrosKeys.length === 0) {
    return { fiado: totalRed };
  }
  const sumaOtros = round2(otrosKeys.reduce((s, k) => s + Number(merged[k] || 0), 0));
  if (sumaOtros > totalRed + 0.05) {
    throw new Error(
      `La suma de los medios ($${sumaOtros.toFixed(2)}) supera el total de la venta ($${totalRed.toFixed(2)})`
    );
  }
  const fiado = round2(Math.max(0, totalRed - sumaOtros));
  const next = {};
  for (const k of otrosKeys) next[k] = merged[k];
  if (fiado > 0.001) next.fiado = fiado;
  return next;
}

function pagosArrayDesdeMontos(montos) {
  return Object.entries(montos || {})
    .filter(([, v]) => round2(v) > 0.001)
    .map(([metodo, monto]) => ({ metodo, monto: round2(monto) }));
}

/** Reparte medios de pago entre cobro de fiado pendiente y venta nueva.
 * El efectivo/transferencia/tarjeta baja primero la deuda vieja; el resto queda en fiado. */
function repartirPagosCombinados(montosPorMetodo, totalCobroFiado, totalVentaNueva) {
  const cobro = round2(Math.max(0, totalCobroFiado));
  const venta = round2(Math.max(0, totalVentaNueva));
  if (cobro < 0.01) {
    return { pagosFiado: null, pagosVenta: { ...montosPorMetodo } };
  }
  if (venta < 0.01) {
    return { pagosFiado: { ...montosPorMetodo }, pagosVenta: null };
  }

  const cashOrder = ['efectivo', 'transferencia', 'tarjeta'];
  const pagosFiado = {};
  const pagosVenta = {};
  let cubiertoCobro = 0;

  for (const k of cashOrder) {
    let left = round2(montosPorMetodo?.[k] || 0);
    if (left <= 0) continue;
    const faltaCobro = round2(cobro - cubiertoCobro);
    if (faltaCobro > 0.001) {
      const take = round2(Math.min(left, faltaCobro));
      pagosFiado[k] = take;
      cubiertoCobro = round2(cubiertoCobro + take);
      left = round2(left - take);
    }
    if (left > 0.001) {
      pagosVenta[k] = round2((pagosVenta[k] || 0) + left);
    }
  }

  const restoCobro = round2(cobro - cubiertoCobro);
  if (restoCobro > 0.001) pagosFiado.fiado = restoCobro;

  const cashVenta = round2(cashOrder.reduce((s, k) => s + (pagosVenta[k] || 0), 0));
  const restoVenta = round2(venta - cashVenta);
  if (restoVenta > 0.001) pagosVenta.fiado = restoVenta;

  return {
    pagosFiado: Object.keys(pagosFiado).length ? pagosFiado : null,
    pagosVenta: Object.keys(pagosVenta).length ? pagosVenta : null
  };
}

/**
 * Registra una venta como varias salidas en una sola transacción.
 * Cantidades pueden ser decimales (ej. kg).
 * @param {object} [authUser] Usuario JWT: rol USER no puede fijar vendedor ni precio (usa datos de sesión y lista de precios).
 * @param {Array<{metodo:string,monto:number}>} [pagos] Varios medios; la suma debe coincidir con el total (±$0,05).
 */
export class Venta {
  static async registrar({ items, usuario, motivo, metodo_pago, pagos, cliente_fiado, authUser }) {
    if (!items || !Array.isArray(items) || items.length === 0) {
      throw new Error('La venta debe incluir al menos un producto');
    }

    const esRolUser = authUser?.rol === 'USER';
    const user = esRolUser
      ? etiquetaVendedor(authUser)
      : (usuario && String(usuario).trim()) || etiquetaVendedor(authUser) || 'Sistema';
    const mot = (motivo && String(motivo).trim()) || 'Venta registrada';

    const lineasPre = [];
    for (const raw of items) {
      const producto_id = Number(raw.producto_id);
      const cantidad = round4(raw.cantidad);
      if (!producto_id || Number.isNaN(cantidad) || cantidad <= 0) {
        throw new Error('Cada línea debe tener un producto válido y cantidad mayor a 0');
      }
      const promoUnidadesRaw =
        raw.promo_unidades != null && raw.promo_unidades !== ''
          ? Number(raw.promo_unidades)
          : null;
      const subtotalHint =
        raw.subtotal != null && raw.subtotal !== '' ? round2(raw.subtotal) : null;
      const promoTotalHint =
        raw.promo_total != null && raw.promo_total !== '' ? round2(raw.promo_total) : null;
      lineasPre.push({
        producto_id,
        cantidad,
        precio_unitario: raw.precio_unitario,
        subtotal_hint: subtotalHint != null && Number.isFinite(subtotalHint) ? subtotalHint : null,
        promo_id: raw.promo_id != null && raw.promo_id !== '' ? Number(raw.promo_id) : null,
        promo_nombre: raw.promo_nombre != null ? String(raw.promo_nombre).trim() : null,
        promo_unidades:
          promoUnidadesRaw != null && !Number.isNaN(promoUnidadesRaw) && promoUnidadesRaw > 0
            ? round4(promoUnidadesRaw)
            : null,
        promo_total:
          promoTotalHint != null && Number.isFinite(promoTotalHint) ? promoTotalHint : null,
        es_cobro_fiado: Boolean(raw.es_cobro_fiado),
        fiado_id:
          raw.fiado_id != null && raw.fiado_id !== '' ? Number(raw.fiado_id) : null
      });
    }

    const ventaGrupoId = crypto.randomUUID();

    const result = await db.transaction(async (tx) => {
      const detalle = [];
      let totalImporte = 0;
      const promoNombreCache = new Map();

      for (const line of lineasPre) {
        const esCobroFiado = Boolean(line.es_cobro_fiado);
        const producto = await tx.get(
          `
          SELECT * FROM productos
          WHERE id = ?
          FOR UPDATE
        `,
          [line.producto_id]
        );

        if (!producto) {
          throw new Error(`Producto no encontrado (id ${line.producto_id})`);
        }

        const sinStock = Boolean(producto.no_controla_stock);
        if (!esCobroFiado && !sinStock) {
          const disp = Number(producto.stock_actual);
          if (disp + 1e-9 < line.cantidad) {
            throw new Error(
              `Stock insuficiente para "${producto.nombre}". Disponible: ${disp}, solicitado: ${line.cantidad}`
            );
          }
        }

        const precioLista = Number(producto.precio_venta);
        const precioEnviado =
          line.precio_unitario !== undefined &&
          line.precio_unitario !== null &&
          line.precio_unitario !== '';

        let precio = precioEnviado ? Number(line.precio_unitario) : precioLista;

        const esEnvaseSistema =
          String(producto.codigo || '')
            .trim()
            .toUpperCase() === 'ENVASE' ||
          String(producto.nombre || '')
            .trim()
            .toUpperCase() === 'ENVASE';
        // Crédito por entrega de envase: precio negativo solo en producto ENVASE sin stock.
        const permiteCreditoEnvase = esEnvaseSistema && sinStock && precio < 0;

        if (Number.isNaN(precio) || (precio < 0 && !permiteCreditoEnvase)) {
          throw new Error(`Precio inválido para "${producto.nombre}"`);
        }

        // Café máquina: siempre precio de lista (salvo promo). Evita importes raros
        // por precio viejo/editado en el carrito (ej. 1129.41 en vez de 1200).
        const esCafeMaquina = esProductoCafeMaquina(producto);
        if (
          esCafeMaquina &&
          !line.promo_id &&
          !permiteCreditoEnvase &&
          !Number.isNaN(precioLista) &&
          precioLista > 0
        ) {
          precio = precioLista;
        }

        // USER sin promo: si el precio enviado supera lista (dato viejo del carrito), usar lista.
        if (
          !esCafeMaquina &&
          esRolUser &&
          !line.promo_id &&
          precioEnviado &&
          !Number.isNaN(precioLista) &&
          precioLista > 0 &&
          !permiteCreditoEnvase
        ) {
          if (precio > precioLista + 0.05) {
            precio = precioLista;
          }
        }

        let subtotalLinea = round2(line.cantidad * precio);
        if (
          line.subtotal_hint != null &&
          Math.abs(line.subtotal_hint - subtotalLinea) <= 0.05
        ) {
          subtotalLinea = line.subtotal_hint;
          if (line.cantidad > 0) precio = round4(subtotalLinea / line.cantidad);
        }
        totalImporte += subtotalLinea;

        let promoNombre = line.promo_nombre || null;
        if (line.promo_id && !promoNombre) {
          if (promoNombreCache.has(line.promo_id)) {
            promoNombre = promoNombreCache.get(line.promo_id);
          } else {
            const promoRow = await tx.get(`SELECT nombre FROM promociones WHERE id = ?`, [
              line.promo_id
            ]);
            promoNombre = promoRow?.nombre || null;
            promoNombreCache.set(line.promo_id, promoNombre);
          }
        }

        detalle.push({
          producto_id: line.producto_id,
          nombre: producto.nombre,
          cantidad: line.cantidad,
          precio,
          subtotalLinea,
          mot,
          user,
          no_controla_stock: sinStock,
          promo_id: line.promo_id,
          promo_nombre: promoNombre,
          promo_unidades: line.promo_unidades,
          promo_total: line.promo_total,
          es_cobro_fiado: esCobroFiado,
          fiado_id: line.fiado_id
        });
      }

      cerrarCentavosGruposPromo(detalle);

      const detalleVenta = detalle.filter((d) => !d.es_cobro_fiado);
      const detalleCobroFiado = detalle.filter((d) => d.es_cobro_fiado);
      let totalCobroFiado = round2(
        detalleCobroFiado.reduce((s, d) => s + d.subtotalLinea, 0)
      );
      const totalVentaNueva = round2(detalleVenta.reduce((s, d) => s + d.subtotalLinea, 0));
      const fiadosCobrarIds = [
        ...new Set(
          detalleCobroFiado.map((d) => d.fiado_id).filter((id) => Number.isFinite(id))
        )
      ];

      if (detalleCobroFiado.length && !fiadosCobrarIds.length) {
        throw new Error('Línea de cobro de fiado sin identificador');
      }

      if (fiadosCobrarIds.length > 0) {
        const pendientesSync = await Fiado._pendientesSyncPorIds(fiadosCobrarIds, tx);
        if (!pendientesSync.length) {
          throw new Error('No hay fiados pendientes para cobrar');
        }
        if (pendientesSync.length !== fiadosCobrarIds.length) {
          throw new Error('Uno o más fiados ya fueron cobrados o no están disponibles');
        }
        totalCobroFiado = round2(
          pendientesSync.reduce((s, r) => s + Number(r.monto || 0), 0)
        );
      }

      const totalRed = round2(totalVentaNueva + totalCobroFiado);

      if (totalRed < -0.009) {
        const tieneCreditoEnvase = detalle.some((d) => Number(d.precio) < 0);
        if (!tieneCreditoEnvase) {
          throw new Error(
            'El total no puede ser negativo. Solo se permite con devolución de envase (ENVASE).'
          );
        }
      }

      const merged = ajustarFiadoComoResto(
        mergeMontosPorMetodo(Array.isArray(pagos) ? pagos : []),
        totalRed
      );
      const clavesPago = Object.keys(merged);

      let metodoPago;
      let desglosesPorLinea;
      let pagosParaFiadoCobro = null;

      const aplicarRepartoPagos = (montosFull) => {
        const { pagosFiado, pagosVenta } = repartirPagosCombinados(
          montosFull,
          totalCobroFiado,
          totalVentaNueva
        );
        pagosParaFiadoCobro = pagosFiado;
        const ventaMerged = pagosVenta || {};
        const clavesVenta = Object.keys(ventaMerged).filter((k) => ventaMerged[k] > 0.001);

        if (detalleVenta.length > 0) {
          if (clavesVenta.length >= 2) {
            metodoPago = 'mixto';
            desglosesPorLinea = allocarDesgloseLineas(
              detalleVenta.map((d) => d.subtotalLinea),
              ventaMerged
            );
          } else if (clavesVenta.length === 1) {
            metodoPago = clavesVenta[0];
            desglosesPorLinea = detalleVenta.map(() => null);
          } else {
            metodoPago = 'efectivo';
            desglosesPorLinea = detalleVenta.map(() => null);
          }
        } else {
          desglosesPorLinea = [];
        }
      };

      if (clavesPago.length >= 2) {
        if (totalRed < -0.009) {
          throw new Error('En una devolución de envase usá un solo método de pago');
        }
        metodoPago = 'mixto';
        const sumPagos = round2(clavesPago.reduce((s, k) => s + merged[k], 0));
        if (Math.abs(totalRed - sumPagos) > 0.05) {
          throw new Error(
            `La suma de los medios de pago ($${sumPagos.toFixed(2)}) debe coincidir con el total de la venta ($${totalRed.toFixed(2)})`
          );
        }
        aplicarRepartoPagos(merged);
      } else if (clavesPago.length === 1) {
        metodoPago = clavesPago[0];
        if (totalRed < -0.009 && metodoPago === 'fiado') {
          throw new Error('La devolución de envase no se puede registrar como fiado');
        }
        const sumPagos = round2(merged[metodoPago]);
        if (Math.abs(totalRed - sumPagos) > 0.05) {
          throw new Error(
            `El importe indicado para ${metodoPago} ($${sumPagos.toFixed(2)}) debe coincidir con el total ($${totalRed.toFixed(2)})`
          );
        }
        aplicarRepartoPagos(merged);
      } else {
        metodoPago = METODOS_VALIDOS.includes(String(metodo_pago || '').toLowerCase())
          ? String(metodo_pago).toLowerCase()
          : 'efectivo';
        if (totalRed < -0.009 && metodoPago === 'fiado') {
          throw new Error('La devolución de envase no se puede registrar como fiado');
        }
        aplicarRepartoPagos({ [metodoPago]: totalRed });
      }

      const ventaMerged =
        totalVentaNueva > 0.009
          ? repartirPagosCombinados(
              clavesPago.length >= 1 ? merged : { [metodoPago]: totalRed },
              totalCobroFiado,
              totalVentaNueva
            ).pagosVenta || {}
          : {};

      const montoFiado =
        totalVentaNueva > 0.009
          ? round2(ventaMerged.fiado || 0) > 0.009
            ? round2(ventaMerged.fiado)
            : metodoPago === 'fiado'
              ? totalVentaNueva
              : 0
          : 0;

      if (montoFiado > 0.009) {
        const nombreFiado = String(cliente_fiado || '').trim();
        if (!nombreFiado) {
          throw new Error('Para ventas en fiado indique el nombre de la persona');
        }
      }

      if (fiadosCobrarIds.length > 0) {
        const fiadoMontos =
          pagosParaFiadoCobro ||
          (clavesPago.length >= 1 ? merged : { [metodoPago]: totalRed });
        const fiadoPagosArr = pagosArrayDesdeMontos(fiadoMontos);
        if (!fiadoPagosArr.length) {
          throw new Error('Indicá cómo se cobra el fiado pendiente');
        }
        await Fiado.aplicarPagoPorIds(
          fiadosCobrarIds,
          {
            pagos: fiadoPagosArr.length >= 1 ? fiadoPagosArr : undefined,
            metodo_pago: fiadoPagosArr.length === 1 ? fiadoPagosArr[0].metodo : undefined,
            monto_total: totalCobroFiado,
            authUser
          },
          tx
        );
      }

      const movimientoIds = [];
      let i = 0;
      for (const d of detalleVenta) {
        let pagosObj = desglosesPorLinea[i];
        if (pagosObj && typeof pagosObj === 'object') {
          const cleaned = {};
          for (const [k, v] of Object.entries(pagosObj)) {
            if (Number(v) > 0.0001) cleaned[k] = round2(v);
          }
          pagosObj = Object.keys(cleaned).length > 0 ? cleaned : null;
        }

        const motivoLinea =
          d.promo_id && d.promo_nombre
            ? `Venta promoción "${d.promo_nombre}"`
            : d.mot;

        const ins = await tx.run(
          `
          INSERT INTO movimientos (
            producto_id, tipo, cantidad, motivo, usuario, precio_unitario, metodo_pago, pagos_desglose,
            promo_id, promo_nombre, venta_grupo_id, promo_unidades
          )
          VALUES (?, 'salida', ?, ?, ?, ?, ?, CAST(? AS JSONB), ?, ?, ?::uuid, ?)
        `,
          [
            d.producto_id,
            d.cantidad,
            motivoLinea,
            d.user,
            d.precio,
            metodoPago,
            pagosObj ? JSON.stringify(pagosObj) : null,
            d.promo_id,
            d.promo_nombre,
            ventaGrupoId,
            d.promo_id ? d.promo_unidades : null
          ]
        );

        movimientoIds.push(ins.lastID);

        if (!d.no_controla_stock) {
          await tx.run(
            `
            UPDATE productos
            SET stock_actual = stock_actual - ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `,
            [d.cantidad, d.producto_id]
          );
        }
        i += 1;
      }

      let fiadoId = null;
      if (montoFiado > 0.009) {
        const detalleTxt = detalleVenta
          .map((d) => `${d.nombre} x${d.cantidad}`)
          .join(', ')
          .slice(0, 500);
        const insF = await tx.run(
          `
          INSERT INTO fiados
            (cliente_nombre, monto, estado, detalle, registrado_por, usuario_id, movimiento_ids)
          VALUES (?, ?, 'pendiente', ?, ?, ?, CAST(? AS JSONB))
        `,
          [
            await (async () => {
              const raw = String(cliente_fiado || '')
                .trim()
                .replace(/\s+/g, ' ');
              const existente = await tx.get(
                `
                SELECT cliente_nombre
                FROM fiados
                WHERE LOWER(TRIM(cliente_nombre)) = LOWER(TRIM(?))
                ORDER BY id ASC
                LIMIT 1
              `,
                [raw]
              );
              return existente?.cliente_nombre || raw;
            })(),
            montoFiado,
            detalleTxt || null,
            user,
            authUser?.id ?? null,
            JSON.stringify(movimientoIds)
          ]
        );
        fiadoId = insF.lastID;
      }

      return {
        movimientoIds,
        totalImporte: totalRed,
        lineas: detalleVenta.length,
        fiadoId,
        montoFiado: montoFiado > 0.009 ? montoFiado : 0,
        fiadosCobrados: fiadosCobrarIds.length
      };
    });

    try {
      result.cafeMaquina = await getContadorCafeMaquinaMes();
    } catch {
      /* no bloquear la venta si falla el contador */
    }

    return result;
  }

  /**
   * Anula una venta del turno abierto: devuelve el stock y quita la venta
   * de la caja, así el efectivo (y el resto de los medios) deja de sumar.
   */
  static async anular({ movimientoIds, authUser }) {
    const idsPedidos = [
      ...new Set(
        (Array.isArray(movimientoIds) ? movimientoIds : [])
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n > 0)
      )
    ];
    if (!idsPedidos.length) {
      throw new Error('No se indicó la venta a anular');
    }

    const rol = String(authUser?.rol || '').toUpperCase();
    if (rol !== 'USER' && !esRolAdmin(rol)) {
      throw new Error('No podés anular ventas');
    }

    return db.transaction(async (tx) => {
      let lineas = await tx.all(
        `
        SELECT id, producto_id, tipo, cantidad, precio_unitario, metodo_pago, pagos_desglose,
               venta_grupo_id, fecha, usuario
        FROM movimientos
        WHERE id = ANY(?::int[])
        FOR UPDATE
      `,
        [idsPedidos]
      );

      if (lineas.length !== idsPedidos.length) {
        throw new Error('No se encontró la venta. Puede que ya esté anulada.');
      }
      if (lineas.some((l) => l.tipo !== 'salida')) {
        throw new Error('Solo se pueden anular ventas');
      }

      const grupos = [...new Set(lineas.map((l) => l.venta_grupo_id).filter(Boolean).map(String))];
      if (grupos.length > 1) {
        throw new Error('Esas líneas no son de la misma venta');
      }

      if (grupos.length === 1) {
        lineas = await tx.all(
          `
          SELECT id, producto_id, tipo, cantidad, precio_unitario, metodo_pago, pagos_desglose,
                 venta_grupo_id, fecha, usuario
          FROM movimientos
          WHERE venta_grupo_id = ?::uuid
            AND tipo = 'salida'
          FOR UPDATE
        `,
          [grupos[0]]
        );
      } else {
        const fecha = lineas[0].fecha;
        const usuario = lineas[0].usuario;
        const misma =
          lineas.every(
            (l) =>
              new Date(l.fecha).getTime() === new Date(fecha).getTime() &&
              String(l.usuario || '') === String(usuario || '')
          );
        if (!misma) {
          throw new Error('Esas líneas no son de la misma venta');
        }
      }

      if (!lineas.length) {
        throw new Error('No se encontró la venta. Puede que ya esté anulada.');
      }

      if (rol === 'USER') {
        const aliases = new Set(aliasesUsuario(authUser).map((a) => a.toLowerCase()));
        const ajena = lineas.some(
          (l) => !aliases.has(String(l.usuario || '').trim().toLowerCase())
        );
        if (ajena) {
          throw new Error('Solo podés anular tus propias ventas');
        }
      }

      const vendedor = await tx.get(
        `
        SELECT id, rol
        FROM usuario
        WHERE LOWER(TRIM(CONCAT(apellido, ', ', nombre))) = LOWER(TRIM(?))
           OR LOWER(TRIM(usuario)) = LOWER(TRIM(?))
        ORDER BY id ASC
        LIMIT 1
      `,
        [lineas[0].usuario || '', lineas[0].usuario || '']
      );

      await assertVentaEnTurnoAbierto(lineas[0].fecha, vendedor);

      const ids = lineas.map((l) => Number(l.id));
      const fiados = await tx.all(
        `
        SELECT id, estado, movimiento_ids
        FROM fiados
        WHERE jsonb_typeof(movimiento_ids) = 'array'
          AND EXISTS (
            SELECT 1
            FROM jsonb_array_elements(movimiento_ids) elem
            WHERE (
              CASE
                WHEN jsonb_typeof(elem) = 'number' THEN (elem::text)::int
                WHEN jsonb_typeof(elem) = 'string' AND (elem #>> '{}') ~ '^[0-9]+$'
                  THEN (elem #>> '{}')::int
                ELSE NULL
              END
            ) = ANY(?::int[])
          )
        FOR UPDATE
      `,
        [ids]
      );

      for (const f of fiados) {
        if (String(f.estado) !== 'pendiente') {
          throw new Error('No se puede anular: el fiado de esta venta ya fue cobrado');
        }
        const idsFiado = idsDesdeJson(f.movimiento_ids);
        const ajeno = idsFiado.some((id) => !ids.includes(id));
        if (ajeno) {
          throw new Error('No se puede anular: el fiado de esta venta incluye otros movimientos');
        }
      }

      if (fiados.length) {
        await tx.run(`DELETE FROM fiados WHERE id = ANY(?::int[])`, [fiados.map((f) => Number(f.id))]);
      }

      const idsProducto = [...new Set(lineas.map((l) => Number(l.producto_id)))];
      const productos = idsProducto.length
        ? await tx.all(
            `SELECT id, nombre, codigo FROM productos WHERE id = ANY(?::int[])`,
            [idsProducto]
          )
        : [];
      const productoPorId = new Map(productos.map((p) => [Number(p.id), p]));
      const detalleLineas = lineas.map((l) => {
        const prod = productoPorId.get(Number(l.producto_id));
        return {
          producto: prod?.nombre || 'Producto',
          codigo: prod?.codigo || null,
          cantidad: Number(l.cantidad || 0),
          precio: l.precio_unitario != null && l.precio_unitario !== '' ? Number(l.precio_unitario) : null,
          importe: round2(Number(l.cantidad || 0) * Number(l.precio_unitario || 0))
        };
      });
      const numero = ids.reduce((min, id) => Math.min(min, id), Infinity);
      const efectivo = efectivoDeLineas(lineas);
      await tx.run(
        `
        INSERT INTO ventas_anuladas (
          numero, venta_fecha, anulado_por, usuario_id, vendedor, vendedor_usuario_id,
          metodo, total, efectivo, fiado_anulado, lineas
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS JSONB))
      `,
        [
          numero,
          lineas[0].fecha,
          etiquetaVendedor(authUser),
          authUser?.id ?? null,
          lineas[0].usuario || null,
          vendedor?.id ?? null,
          textoMetodoLineas(lineas),
          totalDeLineas(lineas),
          efectivo,
          fiados.length > 0,
          JSON.stringify(detalleLineas)
        ]
      );

      const qtyPorProducto = new Map();
      for (const l of lineas) {
        const pid = Number(l.producto_id);
        qtyPorProducto.set(pid, (qtyPorProducto.get(pid) || 0) + Number(l.cantidad || 0));
      }
      for (const pid of [...qtyPorProducto.keys()].sort((a, b) => a - b)) {
        const prod = await tx.get(
          `SELECT id, no_controla_stock FROM productos WHERE id = ? FOR UPDATE`,
          [pid]
        );
        if (!prod || prod.no_controla_stock) continue;
        await tx.run(
          `
          UPDATE productos
          SET stock_actual = stock_actual + ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `,
          [qtyPorProducto.get(pid), pid]
        );
      }

      await tx.run(`DELETE FROM movimientos WHERE id = ANY(?::int[])`, [ids]);

      return {
        ids,
        numero,
        efectivo,
        fiadoAnulado: fiados.length > 0,
        lineas: lineas.length
      };
    });
  }
}

function idsDesdeJson(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0);
}

function desgloseDe(m) {
  let p = m?.pagos_desglose;
  if (!p) return null;
  if (typeof p === 'string') {
    try {
      p = JSON.parse(p);
    } catch {
      return null;
    }
  }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  return p;
}

const ETIQUETA_METODO = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  fiado: 'Fiado',
  uso_negocio: 'Uso en el negocio'
};

function etiquetaMetodo(k) {
  const key = String(k || '').toLowerCase();
  return ETIQUETA_METODO[key] || (key ? key : 'Sin definir');
}

function totalDeLineas(lineas) {
  let n = 0;
  for (const m of lineas) {
    const p = desgloseDe(m);
    const valores = p ? Object.values(p).map(Number).filter((v) => Number.isFinite(v) && v > 0) : [];
    if (valores.length) n += valores.reduce((s, v) => s + v, 0);
    else n += Number(m.cantidad || 0) * Number(m.precio_unitario || 0);
  }
  return round2(n);
}

function textoMetodoLineas(lineas) {
  const desglose = {};
  let mixto = false;
  for (const m of lineas) {
    const p = desgloseDe(m);
    if (p && Object.values(p).some((v) => Number(v) > 0)) {
      mixto = true;
      for (const [k, v] of Object.entries(p)) {
        desglose[k] = (desglose[k] || 0) + Number(v || 0);
      }
    }
  }
  if (mixto) {
    const parts = Object.entries(desglose)
      .filter(([, v]) => v > 0.0001)
      .map(([k, v]) => `${etiquetaMetodo(k)} $${round2(v).toFixed(2)}`);
    return parts.length ? `Mixto (${parts.join(' · ')})` : 'Mixto';
  }
  return etiquetaMetodo(lineas[0]?.metodo_pago);
}

function efectivoDeLineas(lineas) {
  let n = 0;
  for (const m of lineas) {
    const p = desgloseDe(m);
    const tieneDesglose = p && Object.values(p).some((v) => Number(v) > 0);
    if (tieneDesglose) {
      n += Number(p.efectivo || 0);
    } else if (String(m.metodo_pago || '').toLowerCase() === 'efectivo') {
      n += Number(m.cantidad || 0) * Number(m.precio_unitario || 0);
    }
  }
  return round2(n);
}

async function assertVentaEnTurnoAbierto(ventaFecha, vendedor) {
  const esUser = String(vendedor?.rol || '').toUpperCase() === 'USER';
  const apertura = esUser
    ? await AperturaCaja.getAbierta(vendedor.id)
    : await AperturaCaja.getAbierta();

  if (!apertura) {
    throw new Error(
      'No hay una caja abierta. Solo se puede anular una venta del turno en curso, para que el efectivo vuelva a bajar.'
    );
  }

  const ventaTs = new Date(ventaFecha).getTime();
  const aperturaTs = new Date(apertura.created_at).getTime();
  if (!Number.isFinite(ventaTs) || !Number.isFinite(aperturaTs) || ventaTs < aperturaTs) {
    throw new Error(
      'Esta venta es de un turno ya cerrado. Solo se puede anular una venta de la caja que está abierta.'
    );
  }

  const cierre = esUser
    ? await db.get(
        `
        SELECT id
        FROM cierres_caja
        WHERE usuario_id = ?
          AND created_at >= ?::timestamptz
          AND created_at >= ?::timestamptz
        LIMIT 1
      `,
        [vendedor.id, apertura.created_at, ventaFecha]
      )
    : await db.get(
        `
        SELECT id
        FROM cierres_caja
        WHERE created_at >= ?::timestamptz
          AND created_at >= ?::timestamptz
          AND (usuario_id IS NOT DISTINCT FROM ?)
        LIMIT 1
      `,
        [apertura.created_at, ventaFecha, apertura.usuario_id ?? null]
      );

  if (cierre) {
    throw new Error(
      'Esta venta ya quedó en un cierre de caja. Solo se puede anular una venta del turno abierto.'
    );
  }
}
