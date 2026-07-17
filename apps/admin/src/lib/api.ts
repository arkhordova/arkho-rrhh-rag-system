export type DocumentType = 'pdf' | 'url';
export type DocumentStatus = 'PENDING' | 'INDEXING' | 'INDEXED' | 'FAILED';

export interface DocumentRecord {
  docId: string;
  source: string;
  type: DocumentType;
  title?: string;
  status: DocumentStatus;
  chunkCount?: number;
  s3Key?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

function base(apiUrl: string): string {
  if (!apiUrl) {
    throw new Error(
      'Falta configurar PUBLIC_ADMIN_API_URL. Define esta variable de entorno con la URL de la API de administración.'
    );
  }
  return apiUrl.replace(/\/$/, '');
}

async function errorMessage(response: Response): Promise<string> {
  const body = await response.json().catch(() => undefined);
  return (
    (body as { error?: string } | undefined)?.error ??
    `Error ${response.status} en la solicitud.`
  );
}

/** Requests a presigned S3 PUT URL for a PDF upload. */
export async function presignUpload(
  apiUrl: string,
  filename: string,
  contentType: string
): Promise<{ docId: string; url: string }> {
  const response = await fetch(`${base(apiUrl)}/admin/documents/presign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename, contentType }),
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
}

/**
 * Uploads a file to a presigned S3 URL, reporting progress via XHR (fetch
 * has no reliable cross-browser upload-progress event).
 */
export function uploadToPresignedUrl(
  url: string,
  file: File,
  contentType: string,
  onProgress: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Error ${xhr.status} al subir el archivo.`));
    };
    xhr.onerror = () => reject(new Error('Error de red al subir el archivo.'));
    xhr.send(file);
  });
}

/** Registers a URL and enqueues it for ingestion. */
export async function submitUrl(
  apiUrl: string,
  url: string,
  title?: string
): Promise<{ docId: string }> {
  const response = await fetch(`${base(apiUrl)}/admin/urls`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, ...(title ? { title } : {}) }),
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
}

/** Lists every tracked document. */
export async function listDocuments(apiUrl: string): Promise<DocumentRecord[]> {
  const response = await fetch(`${base(apiUrl)}/admin/documents`);
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
}

/** Deletes a document's chunks, file, and metadata row. */
export async function deleteDocument(
  apiUrl: string,
  docId: string
): Promise<{ docId: string; chunksDeleted: number }> {
  const response = await fetch(`${base(apiUrl)}/admin/documents/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
}
