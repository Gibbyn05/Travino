export type AppleCredential = {
  identityToken?: string | null;
  email?: string | null;
  fullName?: { givenName?: string | null; middleName?: string | null; familyName?: string | null } | null;
};

export type AppleAuthDeps = {
  isAvailable: () => Promise<boolean>;
  createNonce: () => string;
  hashNonce: (nonce: string) => Promise<string>;
  signIn: (options: { nonce: string }) => Promise<AppleCredential>;
  signInWithIdToken: (token: string, nonce: string) => Promise<unknown>;
  linkIdentity: (token: string, nonce: string) => Promise<unknown>;
};

export function formatAppleDisplayName(fullName: AppleCredential['fullName']) {
  return [fullName?.givenName, fullName?.middleName, fullName?.familyName].filter((part): part is string => Boolean(part?.trim())).join(' ').trim();
}

export async function runAppleAuth(deps: AppleAuthDeps, linkGuest: boolean) {
  if (!(await deps.isAvailable())) throw new Error('Sign in with Apple is not available on this device.');
  const rawNonce = deps.createNonce();
  const hashedNonce = await deps.hashNonce(rawNonce);
  const credential = await deps.signIn({ nonce: hashedNonce });
  if (!credential.identityToken) throw new Error('Apple did not return an identity token.');
  const result = linkGuest
    ? await deps.linkIdentity(credential.identityToken, rawNonce)
    : await deps.signInWithIdToken(credential.identityToken, rawNonce);
  return { result, credential, displayName: formatAppleDisplayName(credential.fullName) };
}
