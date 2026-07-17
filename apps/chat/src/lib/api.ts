/** A source citation returned alongside a chat answer. */
export interface ChatSource {
  source: string;
  page?: number;
  /**
   * Clickable link to the original source (download endpoint for stored PDFs,
   * with `#page=N`, or the original URL). Absent when there's no reachable file.
   */
  url?: string;
}

/** Response body from POST /query. */
export interface ChatResponse {
  answer: string;
  sources: ChatSource[];
  sessionId?: string;
}

/**
 * Calls the Talento Humano chat API.
 *
 * @param apiUrl     - Base API URL (PUBLIC_CHAT_API_URL), no trailing /query.
 * @param question   - The user's question.
 * @param sessionId  - Optional session id, echoed back by the API.
 * @throws Error with a user-facing message if the request fails.
 */
export async function askQuestion(
  apiUrl: string,
  question: string,
  sessionId?: string
): Promise<ChatResponse> {
  if (!apiUrl) {
    throw new Error(
      'Falta configurar PUBLIC_CHAT_API_URL. Define esta variable de entorno con la URL de la API de chat.'
    );
  }

  const response = await fetch(`${apiUrl.replace(/\/$/, '')}/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, ...(sessionId ? { sessionId } : {}) }),
  });

  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    throw new Error(
      (body as { error?: string } | undefined)?.error ??
        `Error ${response.status} al consultar el asistente.`
    );
  }

  return response.json() as Promise<ChatResponse>;
}
