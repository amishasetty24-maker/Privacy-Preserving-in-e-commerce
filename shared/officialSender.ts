export const AUTHORIZED_KANSO_SENDER = 'dasrameshdas1234@gmail.com';

export function isAuthorizedKansoSender(senderEmail: string): boolean {
  const normalize = (address: string) => address.replace(/\s+/g, '').toLowerCase();
  return normalize(senderEmail) === normalize(AUTHORIZED_KANSO_SENDER);
}
