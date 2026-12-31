import express from 'express';
import crypto from 'crypto';
import { ConfigReporteFaltantes } from '../models/ConfigReporteFaltantes.js';
import { enviarReporteFaltantes, smtpConfigurado } from '../services/reporteFaltantesEmail.js';

const router = express.Router();

/** Vercel Cron envía "Authorization: Bearer <CRON_SECRET>". */
function autorizadoCron(req) {
  const secret = String(process.env.CRON_SECRET || '').trim();
  if (!secret) return false;
  const recibido = Buffer.from(String(req.headers.authorization || ''));
  const esperado = Buffer.from(`Bearer ${secret}`);
  return recibido.length === esperado.length && crypto.timingSafeEqual(recibido, esperado);
}

/**
 * Reporte diario de faltantes + stock bajo, disparado por Vercel Cron (una vez por día).
 * Misma lógica que el cron local (node-cron): respeta el flag "activo" y exige SMTP.
 * La hora configurada en la app no cambia el horario del cron de Vercel.
 */
router.get('/reporte-faltantes', async (req, res) => {
  if (!autorizadoCron(req)) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  try {
    const config = await ConfigReporteFaltantes.get();
    if (!config.activo) {
      console.log('[reporte-faltantes] Cron (Vercel) omitido: reporte desactivado.');
      return res.json({ ok: true, omitido: true, motivo: 'Reporte desactivado en configuración.' });
    }
    if (!smtpConfigurado()) {
      console.warn('[reporte-faltantes] Cron (Vercel) omitido: SMTP no configurado.');
      return res.json({ ok: true, omitido: true, motivo: 'SMTP no configurado.' });
    }
    const resultado = await enviarReporteFaltantes({ forzar: false });
    res.json(resultado);
  } catch (err) {
    console.error('[reporte-faltantes] Error en envío programado (Vercel):', err.message || err);
    res.status(500).json({ error: err.message || 'Error al enviar el reporte' });
  }
});

export default router;
