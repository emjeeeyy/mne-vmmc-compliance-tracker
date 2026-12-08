import { wrapEmail, COLORS, FONT } from './layout';
import { greeting, heading, otpCodeBox, sectionPad } from './components';
import { BuiltEmail } from './otp.template';

/** The three emails of sign-up: the code, "you already have an account", and "your account is ready". None of them ever
 * carries a password. */
function shell(label: string, title: string, name: string, body: string, extraHtml: string, footnote: string): string {
  return wrapEmail({
    bodyHtml: `
    <div ${sectionPad('28px 32px 8px')}>
      <p style="margin:0 0 4px;font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${COLORS.green};">${label}</p>
      ${heading(title)}
      ${greeting(name, body)}
    </div>
    ${extraHtml}
    <div ${sectionPad('0 32px 32px')}>
      <p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.6;color:${COLORS.muted};">${footnote}</p>
    </div>
  `,
  });
}

export function buildSignupCodeEmail({
  name,
  code,
  expiresMinutes,
  requestedAt,
}: {
  name: string;
  code: string;
  expiresMinutes: number;
  requestedAt: Date;
}): BuiltEmail {
  const time = requestedAt.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
  const body = `Enter the code below to create your VMMC TB DOTS Surveillance account. It expires in ${expiresMinutes} minutes.`;
  return {
    subject: 'VMMC TB DOTS — Your sign-up code',
    html: shell(
      'Create Your Account',
      "Here's your sign-up code",
      name,
      body,
      `<div ${sectionPad('0 32px 28px')}>${otpCodeBox(code, `Expires in ${expiresMinutes} minutes &middot; requested at ${time}`)}</div>`,
      "Didn't ask for this? You can ignore this email. No account is made without this code.",
    ),
    text: `Hi ${name},\n\nYour VMMC TB DOTS sign-up code is ${code}. It expires in ${expiresMinutes} minutes.\n\nDidn't ask for this? You can ignore this email. No account is made without this code.`,
  };
}

export function buildAlreadyRegisteredEmail({ name, employeeId }: { name: string; employeeId: string }): BuiltEmail {
  const body = `You already have an account, so there is nothing to create. Log in with your Employee ID, ${employeeId}. Forgot your password? Use "Forgot Password?" on the log in page.`;
  return {
    subject: 'VMMC TB DOTS — You already have an account',
    html: shell('Your Account', 'You already have an account', name, body, '', "Didn't ask for this? You can ignore this email. Nothing has changed."),
    text: `Hi ${name},\n\nYou already have an account, so there is nothing to create. Log in with your Employee ID, ${employeeId}. Forgot your password? Use "Forgot Password?" on the log in page.\n\nDidn't ask for this? You can ignore this email. Nothing has changed.`,
  };
}

export function buildAccountReadyEmail({ name, employeeId }: { name: string; employeeId: string }): BuiltEmail {
  const body = `Your account is ready. Log in with your Employee ID, ${employeeId}, and the password you chose.`;
  return {
    subject: 'VMMC TB DOTS — Your account is ready',
    html: shell('Your Account', 'Your account is ready', name, body, '', "Didn't create this account? Tell the administrator."),
    text: `Hi ${name},\n\nYour account is ready. Log in with your Employee ID, ${employeeId}, and the password you chose.\n\nDidn't create this account? Tell the administrator.`,
  };
}
