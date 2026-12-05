export const ECOM_TOKEN_KEY = 'kanso_goods_jwt';
const PHISH_TOKEN_KEY = 'aegismail_jwt';

export function getEcommerceToken(): string | null {
  return localStorage.getItem(ECOM_TOKEN_KEY);
}

export function setEcommerceToken(token: string | null): void {
  if (token) {
    localStorage.setItem(ECOM_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(ECOM_TOKEN_KEY);
  }
}

export function getPhishingToken(): string | null {
  return localStorage.getItem(PHISH_TOKEN_KEY);
}

export function setPhishingToken(token: string | null): void {
  if (token) {
    localStorage.setItem(PHISH_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(PHISH_TOKEN_KEY);
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data as T;
}

export const ecommerceApi = {
  get: <T>(path: string, auth = false) =>
    requestJson<T>(`/api/ecommerce${path}`, { method: 'GET' }, auth ? getEcommerceToken() : null),
  post: <T>(path: string, body: unknown, auth = false) =>
    requestJson<T>(
      `/api/ecommerce${path}`,
      { method: 'POST', body: JSON.stringify(body) },
      auth ? getEcommerceToken() : null
    ),
  put: <T>(path: string, body: unknown, auth = true) =>
    requestJson<T>(
      `/api/ecommerce${path}`,
      { method: 'PUT', body: JSON.stringify(body) },
      auth ? getEcommerceToken() : null
    ),
  patch: <T>(path: string, body: unknown, auth = true) =>
    requestJson<T>(
      `/api/ecommerce${path}`,
      { method: 'PATCH', body: JSON.stringify(body) },
      auth ? getEcommerceToken() : null
    ),
  del: <T>(path: string, auth = true) =>
    requestJson<T>(`/api/ecommerce${path}`, { method: 'DELETE' }, auth ? getEcommerceToken() : null),
};

export const phishingApi = {
  get: <T>(path: string, auth = false) =>
    requestJson<T>(`/api/phishing${path}`, { method: 'GET' }, auth ? getPhishingToken() : null),
  post: <T>(path: string, body: unknown, auth = false) =>
    requestJson<T>(
      `/api/phishing${path}`,
      { method: 'POST', body: JSON.stringify(body) },
      auth ? getPhishingToken() : null
    ),
  uploadEml: <T>(path: string, formData: FormData) =>
    requestJson<T>(
      `/api/phishing${path}`,
      { method: 'POST', body: formData },
      getPhishingToken()
    ),
  del: <T>(path: string, auth = true) =>
    requestJson<T>(`/api/phishing${path}`, { method: 'DELETE' }, auth ? getPhishingToken() : null),
};
