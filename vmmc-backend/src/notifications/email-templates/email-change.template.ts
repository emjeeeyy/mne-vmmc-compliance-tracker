import { wrapEmail, COLORS, FONT } from './layout';
import { greeting, heading, otpCodeBox, sectionPad } from './components';
import { BuiltEmail } from './otp.template';

export interface EmailChangeCodeParams {
  code: string;
  expiresMinutes: number;
  requestedAt: Date;
}

/** Sent to the NEW address. Its own wording: it is not a sign-in code or a password reset, and must not read like one.
 * It deliberately names nobody: this address is not proven yet, and a mistyped one belongs to a stranger, who must not
 * learn that a named person uses a health-tracking system. */
export function buildEmailChangeCodeEmail({ code, expiresMinutes, requestedAt }: EmailChangeCodeParams): BuiltEmail {
  const time = requestedAt.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });

  const bodyHtml = `
    <div ${sectionPad('28px 32px 8px')}>
      <p style="margin:0 0 4px;font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${COLORS.green};">Email Confirmation</p>
      ${heading('Confirm your new email address')}
      <p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${COLORS.body};">Hello,<br>Someone asked to use this email address for an account on the VMMC TB DOTS Surveillance system. Enter the code below in Account Settings to confirm it. It expires in ${expiresMinutes} minutes.</p>
    </div>
    <div ${sectionPad('0 32px 28px')}>
      ${otpCodeBox(code, `Expires in ${expiresMinutes} minutes &middot; requested at ${time}`)}
    </div>
    <div ${sectionPad('0 32px 32px')}>
      <p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.6;color:${COLORS.muted};"><strong style="color:${COLORS.ink};">Not you?</strong> Ignore this email. Nothing changes unless the code is entered.</p>
    </div>
  `;

  return {
    subject: 'VMMC TB DOTS — Confirm your new email address',
    html: wrapEmail({ bodyHtml }),
    text: `Hello,\n\nSomeone asked to use this email address for an account on the VMMC TB DOTS system. Your confirmation code is ${code}. Enter it in Account Settings within ${expiresMinutes} minutes.\n\nNot you? Ignore this email. Nothing changes unless the code is entered.`,
  };
}

export interface EmailChangedNoticeParams {
  name: string;
  /** Already masked (j***@gmail.com): this goes to the OLD address, whose owner may be someone else. */
  newAddressMasked: string;
  changedAt: Date;
}

/** Sent to the OLD address after the change, so a change nobody meant to make is noticed. */
export function buildEmailChangedNoticeEmail({ name, newAddressMasked, changedAt }: EmailChangedNoticeParams): BuiltEmail {
  const when = changedAt.toLocaleString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  const bodyHtml = `
    <div ${sectionPad('28px 32px 8px')}>
      <p style="margin:0 0 4px;font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${COLORS.green};">Account Notice</p>
      ${heading('Your sign-in email address was changed')}
      ${greeting(name, `The email address for your VMMC TB DOTS Surveillance account was changed to ${newAddressMasked} on ${when}. Sign-in codes and reminders now go to that address.`)}
    </div>
    <div ${sectionPad('0 32px 32px')}>
      <p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.6;color:${COLORS.muted};"><strong style="color:${COLORS.red};">Was this not you?</strong> Tell an administrator right away.</p>
    </div>
  `;

  return {
    subject: 'VMMC TB DOTS — Your sign-in email address was changed',
    html: wrapEmail({ bodyHtml }),
    text: `Hi ${name},\n\nThe email address for your VMMC TB DOTS account was changed to ${newAddressMasked} on ${when}. Sign-in codes and reminders now go to that address.\n\nIf this was not you, tell an administrator right away.`,
  };
}
