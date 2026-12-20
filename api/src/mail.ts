import { HttpError } from './http.js'

/**
 * ponytail: no mail service is chosen yet. Development prints the message; production refuses,
 * because a link to a new password must never end up in a log. Plug the provider in here.
 */
export function assertCanMail(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new HttpError(503, 'mail_unavailable', 'L’envoi d’e-mails n’est pas encore ouvert : demandez au propriétaire de changer votre mot de passe')
  }
}

export function sendMail(mail: { to: string; subject: string; text: string }): void {
  assertCanMail()
  console.log(`\n[mail] ${mail.to}\n${mail.subject}\n${mail.text}\n`)
}
