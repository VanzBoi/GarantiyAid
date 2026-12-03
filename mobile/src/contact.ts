/**
 * The contact details the office keeps with a registration. The mobile number is the one this account signed up
 * and verified with by SMS, so nobody types it again; an email goes along only when the account verified it.
 */
export function verifiedMobile(contactNumber: string | null | undefined): string | null {
  const compact = (contactNumber ?? '').replace(/[\s()-]/g, '');
  if (/^\+639\d{9}$/.test(compact)) return compact;
  if (/^09\d{9}$/.test(compact)) return `+63${compact.slice(1)}`;
  if (/^9\d{9}$/.test(compact)) return `+63${compact}`;
  return null;
}

/** "+639213753150" as people write it: "0921 375 3150". */
export function displayMobile(contactNumber: string | null | undefined): string {
  const e164 = verifiedMobile(contactNumber);
  if (!e164) return contactNumber ?? '';
  const local = `0${e164.slice(3)}`;
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}

/** What a registration sends: the verified number, and the email only when the account verified it. */
export function registrationContact(account: { contactNumber?: string | null; email?: string | null } | null | undefined):
  { contactNumber?: string; email?: string } {
  const contactNumber = verifiedMobile(account?.contactNumber);
  const email = account?.email?.trim();
  return { ...(contactNumber ? { contactNumber } : {}), ...(email ? { email } : {}) };
}
