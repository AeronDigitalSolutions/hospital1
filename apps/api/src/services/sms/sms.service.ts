import { env } from '@chikitsaalye/config';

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
  async sendOtp(phone: string, code: string) {
    const url = new URL('https://control.msg91.com/api/v5/otp');
    url.searchParams.set('template_id', env.MSG91_OTP_TEMPLATE_ID as string);
    url.searchParams.set('mobile', phone.replace(/^\+/, ''));
    url.searchParams.set('otp', code);
    const res = await fetch(url, {
      method: 'POST',
      headers: { authkey: env.MSG91_AUTH_KEY as string, 'content-type': 'application/json' },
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
export const smsProvider: SmsProvider = env.SMS_PROVIDER === 'msg91' ? new Msg91SmsProvider() : consoleSmsProvider;
