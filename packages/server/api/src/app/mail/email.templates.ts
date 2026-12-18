import { OutgoingEmail } from './email.service';

export function invitationEmail(input: {
  websiteName: string;
  email: string;
  role: string;
  link: string;
}): OutgoingEmail {
  const text = [
    `You have been invited to ${input.websiteName} as ${input.role}.`,
    '',
    'Accept the invitation and set your password:',
    input.link,
    '',
    'The link expires in 7 days. If you did not expect this email, ignore it.',
  ].join('\n');
  return {
    to: input.email,
    subject: `Invitation to ${input.websiteName}`,
    text,
    html: `<p>You have been invited to <strong>${input.websiteName}</strong> as <strong>${input.role}</strong>.</p>
<p><a href="${input.link}">Accept the invitation</a> and set your password.</p>
<p>The link expires in 7 days. If you did not expect this email, ignore it.</p>`,
  };
}

export function passwordResetEmail(input: {
  websiteName: string;
  email: string;
  link: string;
}): OutgoingEmail {
  const text = [
    `A password reset was requested for your ${input.websiteName} account.`,
    '',
    'Set a new password:',
    input.link,
    '',
    'The link expires in 1 hour. If you did not request it, ignore this email.',
  ].join('\n');
  return {
    to: input.email,
    subject: `Reset your ${input.websiteName} password`,
    text,
    html: `<p>A password reset was requested for your <strong>${input.websiteName}</strong> account.</p>
<p><a href="${input.link}">Set a new password</a></p>
<p>The link expires in 1 hour. If you did not request it, ignore this email.</p>`,
  };
}
