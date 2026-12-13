import { env } from '@chikitsaalye/config';
import { currentHospitalSettings } from '../hospital-settings.js';

/**
 * SMS delivery for one-time passwords.
 *  - console: writes the code to the server log. Development and tests only; refused in production.
 *  - msg91:   MSG91 OTP API with a DLT-approved template (required for SMS in India).
 */
export interface SmsProvider {
  sendOtp(phone: string, code: string): Promise<void>;
}

class ConsoleSmsProvider implements SmsProvider {
  public readonly sent: Array<{ phone: string; code: string }> = [];
  async sendOtp(phone: string, code: string) {
    this.sent.push({ phone, code });
    if (env.NODE_ENV !== 'test') {
      console.log(`[SMS:console] OTP for ${phone.slice(0, 5)}*****${phone.slice(-2)} is ${code} (development only)`);
    }
  }
}

class Msg91SmsProvider implements SmsProvider {
  constructor(private readonly authKey: string, private readonly templateId: string) {}
  async sendOtp(phone: string, code: string) {
    const url = new URL('https://control.msg91.com/api/v5/otp');
    url.searchParams.set('template_id', this.templateId);
    url.searchParams.set('mobile', phone.replace(/^\+/, ''));
    url.searchParams.set('otp', code);
    const res = await fetch(url, {
      method: 'POST',
      headers: { authkey: this.authKey, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { type?: string; message?: string };
    if (!res.ok || body.type === 'error') {
      throw new Error(`SMS provider rejected the request (${res.status}): ${body.message || 'unknown error'}`);
    }
  }
}

export const consoleSmsProvider = new ConsoleSmsProvider();

/**
 * Sends with the current hospital's SMS account (Admin > Hospitals); sign-in codes, which come
 * before any hospital is chosen, use the home hospital's. The home hospital falls back to MSG91_* env.
 */
export const smsProvider: SmsProvider = {
  async sendOtp(phone: string, code: string) {
    const { sms } = await currentHospitalSettings();
    if (sms.provider === 'msg91') {
      if (!sms.authKey || !sms.otpTemplateId) throw new Error('SMS is not set up for this hospital (MSG91 key or template missing)');
      return new Msg91SmsProvider(sms.authKey, sms.otpTemplateId).sendOtp(phone, code);
    }
    if (env.NODE_ENV === 'production') throw new Error('SMS is not set up for this hospital');
    return consoleSmsProvider.sendOtp(phone, code);
  },
};
