import { useEffect, useRef, useState } from 'preact/hooks';
import { presignUpload, uploadToPresignedUrl, submitUrl } from '../lib/api';
import './UploadPage.css';

export interface UploadPageProps {
  apiUrl: string;
}

type QueueStatus = 'queued' | 'uploading' | 'done' | 'error';

interface QueueItem {
  id: string;
  file: File;
  status: QueueStatus;
  progress: number;
  error?: string;
}

function UploadCloudIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M7.5 17.5h9a3.5 3.5 0 0 0 .5-6.96 5 5 0 0 0-9.62-1.79A4 4 0 0 0 7.5 17.5Z"
      />
      <path
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        d="M12 14.5v-5m0 0-2.1 2.1M12 9.5l2.1 2.1"
      />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linejoin="round"
        d="M7 3.75h7.25L19 8.5V19a1.25 1.25 0 0 1-1.25 1.25H7A1.25 1.25 0 0 1 5.75 19V5A1.25 1.25 0 0 1 7 3.75Z"
      />
      <path stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M14 3.75V8.5h4.75" />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" class="spin" aria-hidden="true">
      <path
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        d="M12 3a9 9 0 1 0 9 9"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        d="m5 12.5 4.5 4.5L19 7"
      />
    </svg>
  );
}

function ErrorIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.25" stroke="currentColor" stroke-width="1.8" />
      <path stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M12 7.5v5.25M12 15.75h.01" />
    </svg>
  );
}

let queueIdCounter = 0;
function nextQueueId(): string {
  queueIdCounter += 1;
  return `upload-${queueIdCounter}`;
}

export default function UploadPage({ apiUrl }: UploadPageProps) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [rejectedNames, setRejectedNames] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const processingRef = useRef(false);

  const [urlValue, setUrlValue] = useState('');
  const [urlTitle, setUrlTitle] = useState('');
  const [urlSubmitting, setUrlSubmitting] = useState(false);
  const [urlError, setUrlError] = useState('');
  const [urlSuccess, setUrlSuccess] = useState('');

  function updateItem(id: string, patch: Partial<QueueItem>) {
    setQueue((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  async function processItem(item: QueueItem) {
    updateItem(item.id, { status: 'uploading', progress: 0, error: undefined });
    try {
      const contentType = item.file.type || 'application/pdf';
      const { url } = await presignUpload(apiUrl, item.file.name, contentType);
      await uploadToPresignedUrl(url, item.file, contentType, (percent) =>
        updateItem(item.id, { progress: percent })
      );
      updateItem(item.id, { status: 'done', progress: 100 });
    } catch (error) {
      updateItem(item.id, {
        status: 'error',
        error: error instanceof Error ? error.message : 'Error al subir el archivo.',
      });
    }
  }

  useEffect(() => {
    if (processingRef.current) return;
    const next = queue.find((item) => item.status === 'queued');
    if (!next) return;
    processingRef.current = true;
    processItem(next).finally(() => {
      processingRef.current = false;
    });
  }, [queue]);

  function addFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    const accepted: File[] = [];
    const rejected: string[] = [];
    for (const file of files) {
      if (file.name.toLowerCase().endsWith('.pdf')) accepted.push(file);
      else rejected.push(file.name);
    }
    setRejectedNames(rejected);
    if (accepted.length) {
      setQueue((current) => [
        ...current,
        ...accepted.map((file) => ({ id: nextQueueId(), file, status: 'queued' as const, progress: 0 })),
      ]);
    }
  }

  function retryItem(id: string) {
    updateItem(id, { status: 'queued', progress: 0, error: undefined });
  }

  function removeItem(id: string) {
    setQueue((current) => current.filter((item) => item.id !== id));
  }

  function clearFinished() {
    setQueue((current) => current.filter((item) => item.status !== 'done'));
  }

  const pendingCount = queue.filter((i) => i.status === 'queued' || i.status === 'uploading').length;
  const doneCount = queue.filter((i) => i.status === 'done').length;
  const settledCount = queue.filter((i) => i.status === 'done' || i.status === 'error').length;

  async function handleUrlSubmit(event: Event) {
    event.preventDefault();
    const url = urlValue.trim();
    if (!url) return;

    setUrlError('');
    setUrlSuccess('');
    setUrlSubmitting(true);
    try {
      await submitUrl(apiUrl, url, urlTitle.trim() || undefined);
      setUrlValue('');
      setUrlTitle('');
      setUrlSuccess('URL enviada. Se indexará en breve.');
    } catch (error) {
      setUrlError(error instanceof Error ? error.message : 'Error al enviar la URL.');
    } finally {
      setUrlSubmitting(false);
    }
  }

  return (
    <div class="upload-page">
      <section class="admin-card">
        <div class="admin-card-header">
          <h2>Subir PDFs</h2>
          {pendingCount > 0 && (
            <span class="upload-summary">
              Subiendo {settledCount + 1} de {queue.length}…
            </span>
          )}
        </div>

        <div
          class={`upload-dropzone ${isDragging ? 'is-dragging' : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setIsDragging(false);
            if (event.dataTransfer?.files?.length) addFiles(event.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
        >
          <UploadCloudIcon />
          <p>
            Arrastra tus PDFs aquí o <span class="upload-dropzone-link">haz clic para seleccionar</span>
          </p>
          <span class="upload-dropzone-hint">Puedes seleccionar varios archivos a la vez</span>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            class="sr-only"
            onInput={(event) => {
              const target = event.target as HTMLInputElement;
              if (target.files?.length) addFiles(target.files);
              target.value = '';
            }}
          />
        </div>

        {rejectedNames.length > 0 && (
          <p class="admin-error">
            Se omitieron por no ser PDF: {rejectedNames.join(', ')}
          </p>
        )}

        {queue.length > 0 && (
          <>
            <ul class="upload-queue">
              {queue.map((item) => (
                <li key={item.id} class={`upload-queue-item status-${item.status}`}>
                  <span class="upload-queue-icon">
                    {item.status === 'uploading' && <SpinnerIcon />}
                    {item.status === 'done' && <CheckIcon />}
                    {item.status === 'error' && <ErrorIcon />}
                    {item.status === 'queued' && <FileIcon />}
                  </span>
                  <div class="upload-queue-info">
                    <span class="upload-queue-name">{item.file.name}</span>
                    {item.status === 'uploading' && (
                      <div class="upload-progress">
                        <div class="upload-progress-bar" style={{ width: `${item.progress}%` }} />
                      </div>
                    )}
                    {item.status === 'error' && <span class="upload-queue-error">{item.error}</span>}
                    {item.status === 'queued' && <span class="upload-queue-hint">En cola…</span>}
                    {item.status === 'done' && <span class="upload-queue-hint">Subido correctamente</span>}
                  </div>
                  <div class="upload-queue-actions">
                    {item.status === 'error' && (
                      <button type="button" class="admin-button ghost" onClick={() => retryItem(item.id)}>
                        Reintentar
                      </button>
                    )}
                    {(item.status === 'queued' || item.status === 'error') && (
                      <button
                        type="button"
                        class="upload-queue-remove"
                        onClick={() => removeItem(item.id)}
                        aria-label={`Quitar ${item.file.name}`}
                      >
                        ×
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {doneCount > 0 && pendingCount === 0 && (
              <button type="button" class="admin-button ghost" onClick={clearFinished}>
                Limpiar completados
              </button>
            )}
          </>
        )}
      </section>

      <section class="admin-card">
        <div class="admin-card-header">
          <h2>Cargar desde una URL</h2>
        </div>
        <form class="admin-form-row" onSubmit={handleUrlSubmit}>
          <input
            type="url"
            placeholder="https://intranet.arkho.io/beneficios"
            value={urlValue}
            onInput={(event) => setUrlValue((event.target as HTMLInputElement).value)}
            disabled={urlSubmitting}
          />
          <input
            type="text"
            placeholder="Título (opcional)"
            value={urlTitle}
            onInput={(event) => setUrlTitle((event.target as HTMLInputElement).value)}
            disabled={urlSubmitting}
          />
          <button type="submit" class="admin-button" disabled={!urlValue.trim() || urlSubmitting}>
            {urlSubmitting ? 'Enviando…' : 'Enviar'}
          </button>
        </form>
        {urlError && <p class="admin-error">{urlError}</p>}
        {urlSuccess && <p class="admin-success">{urlSuccess}</p>}
      </section>
    </div>
  );
}
