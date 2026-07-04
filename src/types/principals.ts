export interface UserPrincipal {
  id: string;
  email: string;
  sessionId: string;
  roles: string[];
  permissions: string[];
}

export interface ApiKeyPrincipal {
  keyId: string;
  merchantId: string;
  type: 'SECRET' | 'PUBLISHABLE';
}
