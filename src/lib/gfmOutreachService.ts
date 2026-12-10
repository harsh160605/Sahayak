import {
  AgentActionType,
  OutreachDeliveryChannel,
  OutreachDeliveryStatus
} from '../types';

export interface OutreachDispatchPayload {
  actionId?: string;
  actionType: AgentActionType;
  targetStudentUid: string;
  targetStudentName: string;
  targetStudentRollNo: string;
  recipientLabel: string;
  recipientEmail?: string;
  subject: string;
  messageBody: string;
  teacherId: string;
  teacherName: string;
}

export interface OutreachDispatchResult {
  channel: OutreachDeliveryChannel;
  deliveryStatus: OutreachDeliveryStatus;
  deliveryNote: string;
}

/**
 * Attempts real external delivery via configured Webhook or EmailJS;
 * gracefully falls back to queued Outbox status so 1-click Mail/WhatsApp works offline.
 */
export async function sendGfmOutreachDispatch(
  payload: OutreachDispatchPayload
): Promise<OutreachDispatchResult> {
  const envVars = ((import.meta as any)?.env ?? {}) as Record<string, string | undefined>;
  const webhookUrl = envVars.VITE_SAHAYAK_EMAIL_WEBHOOK?.trim();
  const emailJsService = envVars.VITE_EMAILJS_SERVICE_ID?.trim();
  const emailJsTemplate = envVars.VITE_EMAILJS_TEMPLATE_ID?.trim();
  const emailJsPublicKey = envVars.VITE_EMAILJS_PUBLIC_KEY?.trim();

  // 1. Custom Cloud Function / Nodemailer Webhook
  if (webhookUrl) {
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: payload.recipientEmail || '',
          recipientLabel: payload.recipientLabel,
          subject: payload.subject,
          text: payload.messageBody,
          studentName: payload.targetStudentName,
          studentRollNo: payload.targetStudentRollNo,
          actionType: payload.actionType,
          sentByTeacherName: payload.teacherName
        })
      });

      if (resp.ok) {
        return {
          channel: 'webhook',
          deliveryStatus: 'sent',
          deliveryNote: `Delivered via Email Webhook to ${payload.recipientEmail || payload.recipientLabel}.`
        };
      }
      return {
        channel: 'webhook',
        deliveryStatus: 'failed_fallback',
        deliveryNote: `Webhook returned HTTP ${resp.status}. Saved to Outbox for 1-click Mail/WhatsApp.`
      };
    } catch {
      return {
        channel: 'webhook',
        deliveryStatus: 'failed_fallback',
        deliveryNote: 'Webhook unreachable. Saved to Outbox for 1-click Mail/WhatsApp.'
      };
    }
  }

  // 2. Direct EmailJS REST API
  if (emailJsService && emailJsTemplate && emailJsPublicKey && payload.recipientEmail) {
    try {
      const resp = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_id: emailJsService,
          template_id: emailJsTemplate,
          user_id: emailJsPublicKey,
          template_params: {
            to_email: payload.recipientEmail,
            to_name: payload.recipientLabel,
            subject: payload.subject,
            message: payload.messageBody,
            student_name: payload.targetStudentName,
            student_roll: payload.targetStudentRollNo,
            from_name: payload.teacherName
          }
        })
      });

      if (resp.ok) {
        return {
          channel: 'emailjs',
          deliveryStatus: 'sent',
          deliveryNote: `Email sent via EmailJS to ${payload.recipientEmail}.`
        };
      }
      return {
        channel: 'emailjs',
        deliveryStatus: 'failed_fallback',
        deliveryNote: `EmailJS returned HTTP ${resp.status}. Saved to Outbox for 1-click Mail/WhatsApp.`
      };
    } catch {
      return {
        channel: 'emailjs',
        deliveryStatus: 'failed_fallback',
        deliveryNote: 'EmailJS unreachable. Saved to Outbox for 1-click Mail/WhatsApp.'
      };
    }
  }

  // 3. Offline / Demo Outbox Queue (ready for 1-click mailto: or WhatsApp dispatch)
  return {
    channel: 'mail_client',
    deliveryStatus: 'queued_for_client',
    deliveryNote: payload.recipientEmail
      ? `Logged in Outreach Outbox for ${payload.recipientEmail} (use 1-click Open Email or WhatsApp).`
      : 'Logged in Outreach Outbox (ready for 1-click Mail/WhatsApp dispatch).'
  };
}

export function buildMailtoHref(params: {
  recipientEmail?: string;
  subject: string;
  messageBody: string;
}): string {
  const to = encodeURIComponent(params.recipientEmail || '');
  const subject = encodeURIComponent(params.subject);
  const body = encodeURIComponent(params.messageBody);
  return `mailto:${to}?subject=${subject}&body=${body}`;
}

export function buildWhatsAppHref(params: {
  subject: string;
  messageBody: string;
}): string {
  const text = encodeURIComponent(`*${params.subject}*\n\n${params.messageBody}`);
  return `https://wa.me/?text=${text}`;
}
