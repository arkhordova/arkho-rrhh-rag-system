import { useEffect, useRef, useState } from 'preact/hooks';
import { askQuestion, type ChatSource } from '../lib/api';
import { renderMarkdown } from '../lib/markdown';
import ThemeToggle from './ThemeToggle';
import logoUrl from '../../assets/logo.png';
import './ChatApp.css';

interface Message {
  role: 'user' | 'assistant' | 'error';
  text: string;
  sources?: ChatSource[];
}

export interface ChatAppProps {
  apiUrl: string;
}

const SUGGESTIONS = [
  '¿Cómo solicito mis vacaciones?',
  '¿Qué beneficios tengo como colaborador de ARKHO?',
  '¿Cuáles son los pasos de onboarding?',
  '¿Dónde encuentro las políticas de la empresa?',
];

const TEXTAREA_MAX_HEIGHT = 160;

/**
 * Strips inline "[Fuente: ...]" / "[Fuentes: ...]" citations the model may
 * still add despite being told not to — the sources pills already show that
 * information, so it shouldn't also appear inside the answer text.
 */
function stripInlineCitations(answer: string): string {
  return answer.replace(/\s*\[Fuentes?:[^\]]*\]/gi, '').trim();
}

/** Renders a source's S3 key/URL as a short, readable label. */
function formatSource(source: string): string {
  const uploadsMatch = source.match(/^uploads\/[^/]+\/(.+)$/);
  if (uploadsMatch) return decodeURIComponent(uploadsMatch[1]);
  try {
    const url = new URL(source);
    return url.hostname + url.pathname;
  } catch {
    return source;
  }
}

function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <img
      class="brand-mark"
      src={logoUrl.src}
      alt=""
      style={{ width: `${size}px`, height: `${size}px` }}
      aria-hidden="true"
    />
  );
}

function ResetIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M4.5 12a7.5 7.5 0 1 1 2.4 5.5M4.5 12V7m0 5h5"
      />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M12 19V5m0 0-6 6m6-6 6 6"
      />
    </svg>
  );
}

export default function ChatApp({ apiUrl }: ChatAppProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, TEXTAREA_MAX_HEIGHT)}px`;
  }, [input]);

  async function send(question: string) {
    if (!question || loading) return;

    setMessages((prev) => [...prev, { role: 'user', text: question }]);
    setInput('');
    setLoading(true);

    try {
      const response = await askQuestion(apiUrl, question, sessionId);
      if (response.sessionId) setSessionId(response.sessionId);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: stripInlineCitations(response.answer), sources: response.sources },
      ]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { role: 'error', text: error instanceof Error ? error.message : 'Ocurrió un error inesperado.' },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event: Event) {
    event.preventDefault();
    send(input.trim());
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send(input.trim());
    }
  }

  function resetConversation() {
    setMessages([]);
    setSessionId(undefined);
    setInput('');
    textareaRef.current?.focus();
  }

  return (
    <div class="chat-app">
      <header class="chat-topbar">
        <div class="chat-brand">
          <BrandMark />
          <span>Talento Humano</span>
        </div>
        <div class="chat-topbar-actions">
          <button
            type="button"
            class="icon-button"
            onClick={resetConversation}
            disabled={messages.length === 0}
            aria-label="Iniciar una nueva conversación"
            title="Nueva conversación"
          >
            <ResetIcon />
          </button>
          <ThemeToggle />
        </div>
      </header>

      <div class="chat-scroll">
        <div class="chat-container">
          {messages.length === 0 ? (
            <div class="chat-welcome">
              <BrandMark size={44} />
              <h1>¿En qué puedo ayudarte?</h1>
              <p>Pregunta sobre onboarding, capacitaciones y beneficios de ARKHO.</p>
              <div class="chat-suggestions">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    type="button"
                    class="chat-suggestion"
                    key={suggestion}
                    onClick={() => send(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div class="chat-messages">
              {messages.map((message, index) => (
                <div class={`chat-message ${message.role}`} key={index}>
                  {message.role !== 'user' && (
                    <span class="chat-message-avatar" aria-hidden="true">
                      <BrandMark size={26} />
                    </span>
                  )}
                  <div class="chat-message-body">
                    {message.role === 'assistant' ? (
                      <div
                        class="chat-bubble markdown-body"
                        dangerouslySetInnerHTML={{ __html: renderMarkdown(message.text) }}
                      />
                    ) : (
                      <div class="chat-bubble">{message.text}</div>
                    )}
                    {message.sources && message.sources.length > 0 && (
                      <div class="chat-sources">
                        <span class="chat-sources-label">Fuentes</span>
                        {message.sources.map((source, sourceIndex) => {
                          const label = `${formatSource(source.source)}${
                            source.page !== undefined ? ` · pág. ${source.page}` : ''
                          }`;
                          return source.url ? (
                            <a
                              class="chat-source-pill"
                              key={sourceIndex}
                              href={source.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Abrir fuente: ${source.source}`}
                            >
                              {label}
                            </a>
                          ) : (
                            <span class="chat-source-pill" key={sourceIndex} title={source.source}>
                              {label}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {loading && (
                <div class="chat-message assistant">
                  <span class="chat-message-avatar" aria-hidden="true">
                    <BrandMark size={26} />
                  </span>
                  <div class="chat-message-body">
                    <div class="chat-typing" aria-label="Escribiendo respuesta">
                      <span></span>
                      <span></span>
                      <span></span>
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>
      </div>

      <div class="chat-composer-wrap">
        <form class="chat-composer" onSubmit={handleSubmit}>
          <textarea
            ref={textareaRef}
            value={input}
            onInput={(event) => setInput((event.target as HTMLTextAreaElement).value)}
            onKeyDown={handleKeyDown}
            placeholder="Escribe tu pregunta…"
            rows={1}
            disabled={loading}
            aria-label="Pregunta para el asistente de Talento Humano"
          />
          <button
            type="submit"
            class="chat-send"
            disabled={loading || !input.trim()}
            aria-label="Enviar pregunta"
          >
            <SendIcon />
          </button>
        </form>
        <p class="chat-disclaimer">El asistente puede cometer errores. Verifica la información importante.</p>
      </div>
    </div>
  );
}
