import { useCallback, useEffect, useRef, useState } from 'react';

export interface ProxyHealthPayload {
  status: 'ok';
  policy_gate: boolean;
  trimmer: boolean;
  taint: boolean;
  taint_mode: 'naive' | 'parameter';
  fail_mode: 'closed' | 'open';
  policy_path: string;
}

function isProxyHealth(value: unknown): value is ProxyHealthPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return data.status === 'ok' &&
    typeof data.policy_gate === 'boolean' && typeof data.trimmer === 'boolean' &&
    typeof data.taint === 'boolean' &&
    (data.taint_mode === 'naive' || data.taint_mode === 'parameter') &&
    (data.fail_mode === 'closed' || data.fail_mode === 'open') &&
    typeof data.policy_path === 'string';
}

export function requestFailure(error: unknown, timedOut: boolean, endpoint: string): string {
  if (timedOut) return `Request to ${endpoint} timed out.`;
  if (error instanceof Error && error.name === 'AbortError') return `Request to ${endpoint} was cancelled.`;
  return `Could not reach ${endpoint}. Check the endpoint, network and CORS configuration.`;
}

export type ProxyProbeStatus = 'idle' | 'probing' | 'online' | 'offline';

function getConfiguredProxyBase(): string | null {
  const configured = import.meta.env.VITE_SHIELD_PROXY_URL as string | undefined;
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  return null;
}

export function isProxyConfigured(): boolean {
  return Boolean(getConfiguredProxyBase()) || import.meta.env.DEV;
}

function resolveHealthEndpoint(): string {
  const base = getConfiguredProxyBase();
  if (base) {
    return `${base}/health`;
  }
  return '/proxy-api/health';
}

export function resolveCompletionsEndpoint(): string {
  const base = getConfiguredProxyBase();
  if (base) {
    return `${base}/v1/chat/completions`;
  }
  return '/proxy-api/v1/chat/completions';
}

export const MISSING_PROXY_URL_MESSAGE =
  'No hosted proxy URL configured — set VITE_SHIELD_PROXY_URL or run locally.';

/**
 * On-demand local/hosted FastAPI proxy health hook.
 * ZERO automatic localhost network polling in default Demo mode.
 */
export function useProxyHealth() {
  const [status, setStatus] = useState<ProxyProbeStatus>('idle');
  const [health, setHealth] = useState<ProxyHealthPayload | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const activeProbe = useRef<AbortController | null>(null);
  useEffect(() => () => { activeProbe.current?.abort(); activeProbe.current = null; }, []);

  const endpointUrl = isProxyConfigured() ? resolveHealthEndpoint() : 'unconfigured';

  const probeHealth = useCallback(async () => {
    // Avoid hitting Vercel's SPA index.html fallback when no proxy URL is configured in production.
    if (!isProxyConfigured()) {
      setHealth(null);
      setStatus('offline');
      setErrorMessage(MISSING_PROXY_URL_MESSAGE);
      setCheckedAt(new Date().toLocaleTimeString());
      return false;
    }

    const url = resolveHealthEndpoint();
    activeProbe.current?.abort();
    setStatus('probing');
    setErrorMessage(null);
    const controller = new AbortController();
    activeProbe.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => { timedOut = true; controller.abort(); }, 3500);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (activeProbe.current !== controller) return false;

      if (!response.ok) {
        setHealth(null);
        setStatus('offline');
        setErrorMessage(`Proxy returned HTTP ${response.status}. Verify FastAPI health at ${url}.`);
        setCheckedAt(new Date().toLocaleTimeString());
        return false;
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.toLowerCase().includes('application/json')) {
        setHealth(null);
        setStatus('offline');
        setErrorMessage(
          `Expected JSON from ${url}, received '${contentType || 'unknown'}'. Check proxy routing or VITE_SHIELD_PROXY_URL.`,
        );
        setCheckedAt(new Date().toLocaleTimeString());
        return false;
      }

      let data: unknown;
      try {
        data = await response.json();
      } catch {
        if (activeProbe.current !== controller) return false;
        setHealth(null);
        setStatus('offline');
        setErrorMessage(`Invalid JSON health response from ${url}.`);
        setCheckedAt(new Date().toLocaleTimeString());
        return false;
      }
      if (activeProbe.current !== controller) return false;
      if (!isProxyHealth(data)) {
        setHealth(null);
        setStatus('offline');
        setErrorMessage(`Unexpected health payload from ${url}.`);
        setCheckedAt(new Date().toLocaleTimeString());
        return false;
      }

      setHealth(data);
      setStatus('online');
      setCheckedAt(new Date().toLocaleTimeString());
      return true;
    } catch (error) {
      if (activeProbe.current !== controller) return false;
      setHealth(null);
      setStatus('offline');
      setErrorMessage(requestFailure(error, timedOut, url));
      setCheckedAt(new Date().toLocaleTimeString());
      return false;
    } finally {
      window.clearTimeout(timeoutId);
      if (activeProbe.current === controller) activeProbe.current = null;
    }
  }, []);

  return { status, health, errorMessage, checkedAt, endpointUrl, probeHealth };
}
