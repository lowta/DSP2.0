import { config } from '../config.js';
import { readWithRetry } from './readWithRetry.js';

export class ApiError extends Error {
  constructor(message, { status, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export async function searchClients({ filtroBusqueda, token, signal }) {
  const url = `${config.apiBaseUrl.replace(/\/$/, '')}${config.endpoint}`;
  try {
    return await readWithRetry(url, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ filtroBusqueda, token }),
      signal,
    }, {read: async response => {
      if (response.status === 204) return {status:204, results:[], message:'No se encontraron resultados'};
      if (!response.ok) {
        const message = [401,403].includes(response.status)
          ? 'La API rechazó el token. Revisalo e intentá de nuevo.'
          : `La API respondió con un error (${response.status}). Intentá de nuevo en unos minutos.`;
        throw new ApiError(message, {status:response.status});
      }
      let payload;
      try { payload = await response.json(); }
      catch(error) {
        if (error instanceof SyntaxError) throw new ApiError('La API devolvió una respuesta inválida. Intentá de nuevo.');
        throw error;
      }
      if (!Array.isArray(payload)) throw new ApiError('La API devolvió una respuesta inválida. Intentá de nuevo.');
      return {status:response.status, results:payload};
    }});
  } catch (error) {
    if (error.name === 'AbortError' || error instanceof ApiError) throw error;
    throw new ApiError(error.name === 'TimeoutError'
      ? 'La API tardó demasiado, incluso después de reintentar. Volvé a buscar en unos momentos.'
      : 'No se pudo conectar con la API después de reintentar. Revisá tu conexión o probá en unos minutos.',
      {details:error});
  }
}
