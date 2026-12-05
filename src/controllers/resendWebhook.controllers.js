// El aviso de Resend (entregado, rebotado, abierto, respuesta…). PÚBLICO: la
// seguridad es la firma, no la sesión. Sin RESEND_WEBHOOK_SECRET no acepta nada.
import { verificarFirmaWebhook } from '../lib/correoResend.js';
import { procesarEvento, REINTENTAR } from '../services/correo/eventosResend.js';

export const webhookResend = async (req, res) => {
    const secreto = process.env.RESEND_WEBHOOK_SECRET;
    if (!secreto) return res.status(503).json({ success: false, message: 'Webhook sin configurar.' });
    const svixId = req.get('svix-id');
    if (!verificarFirmaWebhook({
        secreto, id: svixId, timestamp: req.get('svix-timestamp'), firmas: req.get('svix-signature'), cuerpo: req.body,
    })) return res.status(401).json({ success: false, message: 'Firma no válida.' });

    try {
        const resultado = await procesarEvento({ svixId, evento: JSON.parse(req.body.toString('utf8')) });
        // 503 = «vuelve a mandármelo»: la fila del correo todavía no existe.
        return res.status(resultado === REINTENTAR ? 503 : 200).json({ success: resultado !== REINTENTAR, resultado });
    } catch (e) {
        console.error('❌ [RESEND] webhook:', e.message);
        return res.status(500).json({ success: false });
    }
};
